/**
 * M-DP.1 spec — data-protection scan engine: vocabulary, classification pipeline,
 * scan-state graduation machine. PURE logic: no DB/NATS/transport here — the
 * end-to-end truths (event scan → anomaly row, trigger retract/rearm) belong to
 * the M-DP.4/5 end-user specs against the real fleet.
 *
 * Design sources (ratified): ai-plans/feature-privacy-b3b4-foundations.md —
 * taxonomy 19 types (18 + user_agent, ratified 2027-01-01), format/semantic
 * bifurcation (2027-01-02), three terminal resolution states (2027-01-04),
 * floor+true-zero graduation (2027-01-04), bulk never content-checked (2027-01-04).
 */
import { describe, it, expect } from "bun:test";
import { extJsonStringify } from "@primebrick/sdk";
import {
  DATA_PROTECTION_TYPES,
  classifyColumnStatic,
  scanStringValue,
  walkStringLeaves,
} from "../modules/data-protection/vocabulary.js";
import {
  shouldScan,
  transitionScanState,
  SCAN_RATE_FLOOR,
  type ScanState,
} from "../modules/data-protection/scan-state-machine.js";

// ---------------------------------------------------------------------------
// 1. The vocabulary is a closed, self-consistent, self-testing artifact
// ---------------------------------------------------------------------------

describe("vocabulary structural invariants", () => {
  it("type ids are unique and cover the ratified membership", () => {
    const ids = DATA_PROTECTION_TYPES.map((t) => t.type_id);
    expect(new Set(ids).size).toBe(ids.length);
    // ratified membership — 18 enumerated + user_agent explicitly included
    for (const required of [
      "email_address", "person_name", "ipv4_address", "ipv6_address",
      "phone_number", "tax_identifier", "government_id", "birth_date",
      "postal_address", "geolocation_precise", "credentials", "bank_account",
      "private_communication_content", "biometric_data", "health_data",
      "special_category_art9", "device_identifier", "account_username",
      "user_agent",
    ]) {
      expect(ids).toContain(required);
    }
  });

  it("every type carries class, severity weight and non-empty normative mapping", () => {
    for (const t of DATA_PROTECTION_TYPES) {
      expect(["format", "semantic"]).toContain(t.class);
      expect(t.severity_weight).toBeGreaterThanOrEqual(1);
      expect(t.severity_weight).toBeLessThanOrEqual(5);
      // every type declares at least one normative anchorage — the anomaly
      // must always be able to say WHY the type matters, never bare labels
      expect(t.normative.length).toBeGreaterThan(0);
    }
  });

  it("format types carry at least one content pattern; semantic types carry none", () => {
    // structural honesty of the bifurcation: a semantic type with a content
    // pattern would pretend content can prove a shapeless fact — it cannot
    for (const t of DATA_PROTECTION_TYPES) {
      if (t.class === "format") {
        expect(t.format_patterns.length).toBeGreaterThan(0);
      } else {
        expect(t.format_patterns.length).toBe(0);
      }
    }
  });

  it("every format pattern matches its own positive examples and rejects negatives", () => {
    // the vocabulary is self-testing: each type embeds conformance examples,
    // so a broken regex can never ship silently inside a closed vocabulary
    for (const t of DATA_PROTECTION_TYPES.filter((x) => x.class === "format")) {
      expect(t.examples.positive.length).toBeGreaterThan(0);
      for (const pos of t.examples.positive) {
        expect(
          t.format_patterns.some((p) => p.test(pos)),
          `${t.type_id} must match positive example ${extJsonStringify(pos)}`,
        ).toBe(true);
      }
      for (const neg of t.examples.negative) {
        expect(
          t.format_patterns.some((p) => p.test(neg)),
          `${t.type_id} must reject negative example ${extJsonStringify(neg)}`,
        ).toBe(false);
      }
    }
  });

  it("strong name patterns exist for every type — the static layer never fires untyped", () => {
    for (const t of DATA_PROTECTION_TYPES) {
      expect(t.name_patterns.strong.length).toBeGreaterThan(0);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Static classification — the name/type layer (no content involved)
// ---------------------------------------------------------------------------

describe("classifyColumnStatic — declared truth wins first", () => {
  it("a protected column is terminal and never scan-eligible", () => {
    const v = classifyColumnStatic({
      column: "email",
      pg_type: "text",
      declared: { secured: true },
    });
    expect(v.outcome).toBe("declared-protected");
  });

  it("an opt-out declaration is terminal-exempt", () => {
    const v = classifyColumnStatic({
      column: "customer_name",
      pg_type: "text",
      declared: { opt_out: { reason: "company names, never physical persons" } },
    });
    expect(v.outcome).toBe("declared-exempt");
  });

  it("a strong name match produces a typed suspect with vocab-strong evidence", () => {
    const v = classifyColumnStatic({ column: "email", pg_type: "text", declared: {} });
    expect(v.outcome).toBe("suspect");
    if (v.outcome === "suspect") {
      expect(v.type_id).toBe("email_address");
      expect(v.evidence).toBe("vocab-strong");
    }
  });

  it("first_name / last_name are strong person_name matches", () => {
    for (const col of ["first_name", "last_name", "full_name"]) {
      const v = classifyColumnStatic({ column: col, pg_type: "text", declared: {} });
      expect(v.outcome).toBe("suspect");
      if (v.outcome === "suspect") {
        expect(v.type_id).toBe("person_name");
        expect(v.evidence).toBe("vocab-strong");
      }
    }
  });

  it("bare `name` is weak — never a firing-grade suspect (products.name doctrine)", () => {
    const v = classifyColumnStatic({ column: "name", pg_type: "text", declared: {} });
    // weak signal: the catalog may show it as posture, but it is never
    // anomaly-firing evidence — a product, a project, a file all have a name
    if (v.outcome === "suspect") {
      expect(v.evidence).toBe("vocab-weak");
    } else {
      expect(v.outcome).toBe("clean-slate");
    }
  });

  it("an inet-typed column is a pg-hint suspect for ip types even with an innocent name", () => {
    const v = classifyColumnStatic({ column: "connection_meta", pg_type: "inet", declared: {} });
    expect(v.outcome).toBe("suspect");
    if (v.outcome === "suspect") {
      expect(["ipv4_address", "ipv6_address"]).toContain(v.type_id);
      expect(v.evidence).toBe("pg-hint");
    }
  });

  it("an innocent column with no signals is clean-slate — but still content-watched", () => {
    const v = classifyColumnStatic({ column: "temp_foo", pg_type: "text", declared: {} });
    expect(v.outcome).toBe("clean-slate");
  });
});

// ---------------------------------------------------------------------------
// 3. Content scan — the format battery on values (the anti-sprawl discovery)
// ---------------------------------------------------------------------------

describe("scanStringValue — format battery", () => {
  it("an email inside an innocently-named value is discovered — anti-sprawl", () => {
    const hits = scanStringValue("call back michael.sogos@example.com asap");
    expect(hits).toContain("email_address");
  });

  it("an IPv4 literal is discovered regardless of context", () => {
    const hits = scanStringValue("host failed at 192.168.1.24 timeout");
    expect(hits).toContain("ipv4_address");
  });

  it("a person name produces zero hits — semantic truth is never content business", () => {
    // "Michael Sogos" and "Acme Widget" are the same string structurally;
    // the scan must return NOTHING — no regex of personhood can exist
    const hits = scanStringValue("Michael Sogos");
    expect(hits).toEqual([]);
  });

  it("plain noise words produce no hits at all", () => {
    expect(scanStringValue("Foo")).toEqual([]);
    expect(scanStringValue("Vattelapesca")).toEqual([]);
    expect(scanStringValue("quarterly report draft")).toEqual([]);
  });

  it("a value carrying two shapes yields both types — multi-type discovery", () => {
    const hits = scanStringValue("reach me at mario.rossi@example.com or +39 333 1234567");
    expect(hits).toContain("email_address");
    expect(hits).toContain("phone_number");
  });

  it("credential shapes are discovered — bcrypt hashes never belong in plaintext columns", () => {
    const hits = scanStringValue("note: legacy hash $2b$12$LJ3m4y5uXmXqE3WfJ8Z7QeKqYgD1WmH7yHn8vY1kFhG2jXw9s0uGe migrated");
    expect(hits).toContain("credentials");
  });
});

describe("walkStringLeaves — jsonb recursive extraction", () => {
  it("string leaves inside nested objects are all reached", () => {
    const leaves = walkStringLeaves({ contact: { email: "a@b.c", deep: [{ note: "x" }] }, n: 42 });
    expect(leaves).toContain("a@b.c");
    expect(leaves).toContain("x");
    expect(leaves.length).toBe(2);
  });

  it("non-string values are never scanned as strings", () => {
    expect(walkStringLeaves({ a: 1, b: true, c: null })).toEqual([]);
  });

  it("plain strings are their own single leaf", () => {
    expect(walkStringLeaves("hello")).toEqual(["hello"]);
  });
});

// ---------------------------------------------------------------------------
// 4. The scan-state machine — statistical graduation (format types only)
// ---------------------------------------------------------------------------

function freshState(over: Partial<ScanState> = {}): ScanState {
  return {
    status: "watching",
    scan_rate: 1,
    consecutive_clean: 0,
    writes_seen: 0,
    hits: 0,
    ...over,
  };
}

describe("transitionScanState — graduation physics", () => {
  it("a hit in watching state confirms and resets everything to full scan", () => {
    const s = transitionScanState(freshState(), { hit: true });
    expect(s.status).toBe("confirmed_sensitive");
    expect(s.scan_rate).toBe(1);
    expect(s.consecutive_clean).toBe(0);
    expect(s.hits).toBe(1);
  });

  it("consecutive clean scans grow the streak and eventually halve the scan rate", () => {
    let s = freshState();
    // first threshold crossing must raise the rate — the exact constants
    // live in the implementation, but the progression physics is pinned
    let sawDecay = false;
    for (let i = 0; i < 300 && !sawDecay; i++) {
      s = transitionScanState(s, { hit: false });
      if (s.scan_rate > 1) sawDecay = true;
    }
    expect(sawDecay).toBe(true);
  });

  it("the rate never exceeds the floor — the column never becomes fully blind", () => {
    let s = freshState();
    for (let i = 0; i < 20000; i++) {
      s = transitionScanState(s, { hit: false });
    }
    expect(s.scan_rate).toBeLessThanOrEqual(SCAN_RATE_FLOOR);
    expect(s.scan_rate).toBe(SCAN_RATE_FLOOR);
  });

  it("a single hit at any graduation level resets to full scan — hysteresis", () => {
    let s = freshState();
    for (let i = 0; i < 20000; i++) s = transitionScanState(s, { hit: false });
    expect(s.scan_rate).toBe(SCAN_RATE_FLOOR);
    s = transitionScanState(s, { hit: true });
    expect(s.scan_rate).toBe(1);
    expect(s.consecutive_clean).toBe(0);
    expect(s.status).toBe("confirmed_sensitive");
  });

  it("terminal states are absorbing — no scan outcome moves them", () => {
    for (const terminal of ["resolved_protected", "resolved_optout", "resolved_exempt"] as const) {
      const s = transitionScanState(freshState({ status: terminal }), { hit: true });
      expect(s.status).toBe(terminal);
    }
  });
});

describe("shouldScan — deterministic stateless sampling", () => {
  it("rate 1 scans every event", () => {
    for (const uuid of ["a", "b", "c", "01957642-8f3a-7b00-8000-000000000001"]) {
      expect(shouldScan(uuid, 1)).toBe(true);
    }
  });

  it("the decision is deterministic — same uuid, same verdict, forever", () => {
    const uuid = "01957642-8f3a-7b00-8000-000000000042";
    const first = shouldScan(uuid, 8);
    for (let i = 0; i < 100; i++) expect(shouldScan(uuid, 8)).toBe(first);
  });

  it("higher rates scan strictly less often over a population", () => {
    const uuids = Array.from({ length: 2000 }, (_, i) => `uuid-population-member-${i}`);
    const count = (rate: number) => uuids.filter((u) => shouldScan(u, rate)).length;
    const r1 = count(1);
    const r8 = count(8);
    const r128 = count(128);
    expect(r1).toBe(2000);
    expect(r8).toBeLessThan(r1);
    expect(r128).toBeLessThan(r8);
    // sanity band: 1/128 of 2000 ~= 15 — accept a wide statistical band, the
    // point is orders-of-magnitude decay, never exact ratios
    expect(r128).toBeGreaterThan(0);
    expect(r128).toBeLessThan(120);
  });
});
