/**
 * M-DP.4 spec — the scan engine: event scan-set extraction, content scan
 * execution, outcome composition. PURE logic: no DB/NATS — the intake
 * callable and the persistence wiring are thin adaptation over these
 * functions; the end-to-end truth (write via real API → typed anomaly)
 * is the end-user proof on the real fleet.
 *
 * Design source (ratified 2027-01-04, ledger M-DP.4/5 census-closure):
 * scan set = delta keys on update / after keys on create-duplicate-restore
 * (the honest physics — scan only what actually changed); bulk actions
 * never content-checked (user ratification, they are thin by contract);
 * sampling is the stateless hash of the event uuid; anomalies carry one
 * precise dp_type each, zero user values — references only.
 */
import { describe, it, expect } from "bun:test";
import { extJsonStringify } from "@primebrick/sdk";
import {
  extractScanUnits,
  scanValueTypes,
  composeScanOutcome,
  severityForDpType,
  anomalySubjectFor,
  type EntityEventPayload,
} from "../modules/data-protection/scan-engine.js";

const plan = (entries: [string, number][]): { column: string; scan_rate: number }[] =>
  entries.map(([column, scan_rate]) => ({ column, scan_rate }));

function writeEvent(partial: {
  action: string;
  after?: Record<string, unknown> | null;
  delta?: Record<string, { old: unknown; new: unknown }> | null;
  uuid?: string;
}): EntityEventPayload {
  return {
    event: {
      schema: 3,
      service: "crm",
      subject: `events.crm.customer.${partial.uuid ?? "u1"}`,
      emitted_at: new Date().toISOString(),
      emitted_by: "crm",
      action: partial.action as never,
      entity: "customer",
      uuid: partial.uuid ?? "018e4f2a-0000-7000-8000-000000000001",
    },
    entity_diff: {
      before: null,
      after: partial.after ?? null,
      delta: partial.delta ?? null,
    },
  };
}

// ---------------------------------------------------------------------------
// 1. scan-set extraction — the honest physics of what changed
// ---------------------------------------------------------------------------

describe("extractScanUnits — what actually gets scanned", () => {
  it("create scans every planned column present in after", () => {
    const units = extractScanUnits(
      writeEvent({ action: "create", after: { notes: "hello", city: "Milano", other: "x" } }),
      plan([["notes", 1], ["city", 1]]),
    );
    expect(units.map((u) => u.column).sort()).toEqual(["city", "notes"]);
  });

  it("update scans ONLY the delta-touched planned columns — unchanged columns carry nothing new to verify", () => {
    const units = extractScanUnits(
      writeEvent({
        action: "update",
        after: { notes: "new text", city: "Milano" },
        delta: { notes: { old: "old", new: "new text" } },
      }),
      plan([["notes", 1], ["city", 1]]),
    );
    expect(units.map((u) => u.column)).toEqual(["notes"]);
  });

  it("the scanned value is the after-truth, never the delta echo", () => {
    const units = extractScanUnits(
      writeEvent({
        action: "update",
        after: { notes: "after-value" },
        delta: { notes: { old: "o", new: "delta-value" } },
      }),
      plan([["notes", 1]]),
    );
    expect(units[0].value).toBe("after-value");
  });

  it("update with absent delta degrades to after keys — defensive, never a silent skip", () => {
    const units = extractScanUnits(
      writeEvent({ action: "update", after: { notes: "x", city: "y" }, delta: null }),
      plan([["notes", 1]]),
    );
    expect(units.map((u) => u.column)).toEqual(["notes"]);
  });

  it("delete/purge carry no new content — nothing to scan", () => {
    for (const action of ["delete", "purge", "bulk_delete", "bulk_purge"]) {
      const units = extractScanUnits(
        writeEvent({ action, after: null }),
        plan([["notes", 1]]),
      );
      expect(units, action).toEqual([]);
    }
  });

  it("bulk writes are NEVER content-checked — ratified, they are thin by contract", () => {
    for (const action of ["bulk_create", "bulk_update", "bulk_restore"]) {
      const units = extractScanUnits(
        writeEvent({ action, after: { notes: "should-not-scan@example.com" } }),
        plan([["notes", 1]]),
      );
      expect(units, action).toEqual([]);
    }
  });

  it("duplicate and restore DO scan — a copy reintroduces content into the world", () => {
    for (const action of ["duplicate", "restore"]) {
      const units = extractScanUnits(
        writeEvent({ action, after: { notes: "copied" } }),
        plan([["notes", 1]]),
      );
      expect(units, action).toHaveLength(1);
    }
  });

  it("columns absent from the plan are never scanned — terminal or foreign", () => {
    const units = extractScanUnits(
      writeEvent({ action: "create", after: { notes: "x", secret_notes: "y" } }),
      plan([["notes", 1]]),
    );
    expect(units.map((u) => u.column)).toEqual(["notes"]);
  });

  it("sampling: rate-1 columns scan every write, floor columns scan only their partition — deterministic per event uuid", () => {
    // find two uuids hashing into different partitions mod 4 by probing
    const inPartition: string[] = [];
    const outPartition: string[] = [];
    for (let i = 0; i < 40 && (inPartition.length < 2 || outPartition.length < 2); i++) {
      const uuid = `018e4f2a-0000-7000-8000-${String(i).padStart(12, "0")}`;
      const probe = extractScanUnits(writeEvent({ action: "create", after: { notes: "x" }, uuid }), plan([["notes", 4]]));
      (probe.length > 0 ? inPartition : outPartition).push(uuid);
    }
    expect(inPartition.length).toBeGreaterThan(0);
    expect(outPartition.length).toBeGreaterThan(0);
    // determinism: same uuid, same verdict, every time
    const again = extractScanUnits(writeEvent({ action: "create", after: { notes: "x" }, uuid: inPartition[0] }), plan([["notes", 4]]));
    expect(again).toHaveLength(1);
    // unsampled writes produce NO scan unit — and no state interaction at all
    const skipped = extractScanUnits(writeEvent({ action: "create", after: { notes: "x" }, uuid: outPartition[0] }), plan([["notes", 4]]));
    expect(skipped).toEqual([]);
  });

  it("columns absent from after yield no unit even when planned and delta-touched", () => {
    const units = extractScanUnits(
      writeEvent({
        action: "update",
        after: { city: "Milano" },
        delta: { notes: { old: "a", new: null } },
      }),
      plan([["notes", 1]]),
    );
    expect(units).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 2. content scan execution — the format battery over string leaves
// ---------------------------------------------------------------------------

describe("scanValueTypes — the content battery", () => {
  it("a plain email string hits email_address", () => {
    expect(scanValueTypes("reach me at mario.rossi@example.com please")).toContain("email_address");
  });

  it("an IPv4 in prose hits ipv4_address", () => {
    expect(scanValueTypes("client connected from 192.168.10.42 yesterday")).toContain("ipv4_address");
  });

  it("jsonb leaves scan recursively — the sprawl net", () => {
    const hits = scanValueTypes({ note: "debug", nested: { contact: ["x", "mario@example.com"] } });
    expect(hits).toContain("email_address");
  });

  it("clean content hits nothing", () => {
    expect(scanValueTypes("Milano città, prodotto XW-42, quantità 3")).toEqual([]);
  });

  it("non-string values never scan", () => {
    expect(scanValueTypes(42)).toEqual([]);
    expect(scanValueTypes(null)).toEqual([]);
    expect(scanValueTypes({ n: 1, b: true })).toEqual([]);
  });

  it("multiple types in one value produce multiple distinct hits", () => {
    const hits = scanValueTypes("mario@example.com wrote from 10.0.0.8");
    expect(hits).toContain("email_address");
    expect(hits).toContain("ipv4_address");
  });
});

// ---------------------------------------------------------------------------
// 3. outcome composition — one precise type per anomaly, zero user values
// ---------------------------------------------------------------------------

describe("composeScanOutcome — findings and their shape", () => {
  const unit = { column: "notes", value: "mario@example.com", scan_rate: 1 };

  it("one anomaly draft per hit type — two types in one column are two distinct findings", () => {
    const outcome = composeScanOutcome(
      { service: "crm", entity: "customer", eventUuid: "evt-1" },
      unit,
      ["email_address", "ipv4_address"],
    );
    expect(outcome.anomalies).toHaveLength(2);
    const types = outcome.anomalies.map((a) => a.dp_type);
    expect(types).toContain("email_address");
    expect(types).toContain("ipv4_address");
  });

  it("the anomaly NEVER carries user values — references only, the doctrine is enforcement", () => {
    const outcome = composeScanOutcome(
      { service: "crm", entity: "customer", eventUuid: "evt-1" },
      unit,
      ["email_address"],
    );
    const serialized = extJsonStringify(outcome.anomalies[0]);
    expect(serialized).not.toContain("mario@example.com");
    expect(serialized).not.toContain("mario");
    expect(outcome.anomalies[0].evidence.event_uuid).toBe("evt-1");
  });

  it("evidence grade is content-confirmed for scan hits — the strong verdict", () => {
    const outcome = composeScanOutcome(
      { service: "crm", entity: "customer", eventUuid: "evt-1" },
      unit,
      ["email_address"],
    );
    expect(outcome.anomalies[0].evidence.evidence_grade).toBe("content-confirmed");
    expect(outcome.anomalies[0].evidence.scan_rate_at_hit).toBe(1);
  });

  it("no hits → zero anomalies, the column scan is clean", () => {
    const outcome = composeScanOutcome(
      { service: "crm", entity: "customer", eventUuid: "evt-1" },
      unit,
      [],
    );
    expect(outcome.anomalies).toEqual([]);
  });
});

describe("severity and subject shaping", () => {
  it("severity weight maps 1-2 LOW, 3 MEDIUM, 4 HIGH, 5 CRITICAL", () => {
    expect(severityForDpType("user_agent")).toBe("LOW"); // weight 2
    expect(severityForDpType("email_address")).toBe("MEDIUM"); // weight 3
    expect(severityForDpType("tax_identifier")).toBe("HIGH"); // weight 4
    expect(severityForDpType("health_data")).toBe("CRITICAL"); // weight 5
    expect(severityForDpType("credentials")).toBe("CRITICAL"); // weight 5
  });

  it("the subject is the precise locator — dedup per type-in-column comes free", () => {
    expect(anomalySubjectFor("crm", "customer", "notes", "email_address")).toBe(
      "crm.customer.notes#email_address",
    );
  });
});
