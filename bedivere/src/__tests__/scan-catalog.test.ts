/**
 * M-DP.3c spec — the federated scan catalog: initial-state classification,
 * census-diff transitions, scan-plan composition. PURE logic: no DB/NATS —
 * the wiring (service_registry read, boot refresh, register subscription)
 * is thin adaptation over these functions.
 *
 * Design source (ratified 2027-01-04, ledger M-DP.3c): one persisted table
 * for non-derivable truth only; census facts never copied. Initial state is
 * a 5-way classification; refresh diffs implement the cure, the rewatch,
 * and the retirement — soft, never destructive.
 */
import { describe, it, expect } from "bun:test";
import {
  classifyInitialState,
  diffCensusForService,
  composeScanPlan,
  type CensusColumnFacts,
  type ScanCatalogRow,
} from "../modules/data-protection/scan-catalog.js";

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

let rowSeq = 0;
function row(partial: Partial<ScanCatalogRow> & Pick<ScanCatalogRow, "entity" | "column_name" | "status">): ScanCatalogRow {
  rowSeq += 1;
  return {
    uuid: `00000000-0000-0000-0000-${String(rowSeq).padStart(12, "0")}`,
    service_code: "crm",
    suspected_type: null,
    evidence_grade: null,
    scan_rate: 1,
    ...partial,
  };
}

const col = (name: string, extra: Partial<CensusColumnFacts> = {}): CensusColumnFacts => ({
  name,
  pg_type: "text",
  ...extra,
});

// ---------------------------------------------------------------------------
// 1. initial-state classification — the 5-way discovery verdict
// ---------------------------------------------------------------------------

describe("classifyInitialState — discovery verdicts", () => {
  it("secured column → resolved_protected directly: the value never enters the stream", () => {
    const v = classifyInitialState(col("email", { secured: true, personal_data: true }));
    expect(v.status).toBe("resolved_protected");
    expect(v.suspected_type).toBeNull();
  });

  it("privacy_opt_out → resolved_optout directly: signed author truth", () => {
    const v = classifyInitialState(col("customer_name", { privacy_opt_out: { reason: "company legal names" } }));
    expect(v.status).toBe("resolved_optout");
    expect(v.suspected_type).toBeNull();
  });

  it("strong semantic name match (first_name) → confirmed_sensitive at discovery — the name IS the maximum evidence", () => {
    const v = classifyInitialState(col("first_name"));
    expect(v.status).toBe("confirmed_sensitive");
    expect(v.suspected_type as string).toBe("person_name");
    expect(v.evidence_grade).toBe("vocab-strong");
  });

  it("strong format name match (email) → confirmed_sensitive: structural truth, content may only upgrade evidence", () => {
    const v = classifyInitialState(col("email"));
    expect(v.status).toBe("confirmed_sensitive");
    expect(v.suspected_type as string).toBe("email_address");
    expect(v.evidence_grade).toBe("vocab-strong");
  });

  it("pg_type physical hint (inet) → confirmed_sensitive with pg-hint evidence", () => {
    const v = classifyInitialState(col("connection_addr", { pg_type: "inet" }));
    expect(v.status).toBe("confirmed_sensitive");
    expect(v.evidence_grade).toBe("pg-hint");
    expect(["ipv4_address", "ipv6_address"]).toContain(v.suspected_type as string);
  });

  it("weak name match (bare `name` — the products.name doctrine) → watching, suspicion recorded, NEVER firing", () => {
    const v = classifyInitialState(col("name"));
    expect(v.status).toBe("watching");
    expect(v.suspected_type as string).toBe("person_name");
    expect(v.evidence_grade).toBe("vocab-weak");
  });

  it("clean-slate column → watching, no suspicion facts", () => {
    const v = classifyInitialState(col("sort_order"));
    expect(v.status).toBe("watching");
    expect(v.suspected_type).toBeNull();
    expect(v.evidence_grade).toBeNull();
  });

  it("declared truth wins over any heuristic — a secured `email` is protected, never suspected", () => {
    const v = classifyInitialState(col("email", { secured: true }));
    expect(v.status).toBe("resolved_protected");
    expect(v.suspected_type).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 2. census diff — the refresh transitions
// ---------------------------------------------------------------------------

describe("diffCensusForService — refresh transitions", () => {
  it("a never-seen column inserts with its classified initial state", () => {
    const actions = diffCensusForService("crm", [
      { entity: "customer", columns: [col("first_name"), col("sort_order")] },
    ], []);
    const inserts = actions.filter((a) => a.kind === "insert");
    expect(inserts).toHaveLength(2);
    const fn = inserts.find((a) => a.kind === "insert" && a.column === "first_name");
    expect(fn && fn.kind === "insert" && fn.init.status).toBe("confirmed_sensitive");
    const so = inserts.find((a) => a.kind === "insert" && a.column === "sort_order");
    expect(so && so.kind === "insert" && so.init.status).toBe("watching");
  });

  it("a column gaining secured transitions to resolved_protected — the cure", () => {
    const existing = [row({ entity: "customer", column_name: "email", status: "confirmed_sensitive" })];
    const actions = diffCensusForService("crm", [
      { entity: "customer", columns: [col("email", { secured: true })] },
    ], existing);
    expect(actions).toEqual([
      { kind: "resolve", uuid: existing[0].uuid, to: "resolved_protected" },
    ]);
  });

  it("a column gaining privacy_opt_out transitions to resolved_optout", () => {
    const existing = [row({ entity: "customer", column_name: "customer_name", status: "watching" })];
    const actions = diffCensusForService("crm", [
      { entity: "customer", columns: [col("customer_name", { privacy_opt_out: { reason: "legal names" } })] },
    ], existing);
    expect(actions).toEqual([
      { kind: "resolve", uuid: existing[0].uuid, to: "resolved_optout" },
    ]);
  });

  it("a column LOSING its declaration rewatches fresh — the automatic reactivation", () => {
    const existing = [row({ entity: "customer", column_name: "email", status: "resolved_protected" })];
    const actions = diffCensusForService("crm", [
      { entity: "customer", columns: [col("email")] },
    ], existing);
    // the rewatch carries the FRESH classification: a column named `email`
    // losing protection is immediately confirmed-suspect again — never a
    // neutral watcher (its strong name is standing structural evidence)
    expect(actions).toEqual([
      {
        kind: "rewatch",
        uuid: existing[0].uuid,
        init: { status: "confirmed_sensitive", suspected_type: "email_address", evidence_grade: "vocab-strong" },
      },
    ]);
  });

  it("a resolved_optout column losing the opt-out rewatches too", () => {
    const existing = [row({ entity: "customer", column_name: "customer_name", status: "resolved_optout" })];
    const actions = diffCensusForService("crm", [
      { entity: "customer", columns: [col("customer_name")] },
    ], existing);
    // customer_name carries the bare `name` token — weak person_name match:
    // the rewatch is a watching restart WITH the weak suspicion recorded
    // (recorded, never firing — the products.name doctrine)
    expect(actions).toEqual([
      { kind: "rewatch", uuid: existing[0].uuid, init: { status: "watching", suspected_type: "person_name", evidence_grade: "vocab-weak" } },
    ]);
  });

  it("operator-exempt stays exempt when nothing changes — the operator decision holds", () => {
    const existing = [row({ entity: "customer", column_name: "temp_notes", status: "resolved_exempt" })];
    const actions = diffCensusForService("crm", [
      { entity: "customer", columns: [col("temp_notes")] },
    ], existing);
    expect(actions).toEqual([]);
  });

  it("operator-exempt is promoted to resolved_protected when protection arrives — physical truth beats organizational", () => {
    const existing = [row({ entity: "customer", column_name: "temp_notes", status: "resolved_exempt" })];
    const actions = diffCensusForService("crm", [
      { entity: "customer", columns: [col("temp_notes", { secured: true })] },
    ], existing);
    expect(actions).toEqual([
      { kind: "resolve", uuid: existing[0].uuid, to: "resolved_protected" },
    ]);
  });

  it("a column vanished from the census retires — soft, never destructive", () => {
    const existing = [row({ entity: "customer", column_name: "legacy_field", status: "watching" })];
    const actions = diffCensusForService("crm", [
      { entity: "customer", columns: [col("email")] },
    ], existing);
    const retire = actions.find((a) => a.kind === "retire");
    expect(retire).toBeTruthy();
    expect(retire && retire.kind === "retire" && retire.uuid).toBe(existing[0].uuid);
  });

  it("an entity vanished entirely retires all its columns", () => {
    const existing = [
      row({ entity: "legacy_thing", column_name: "a", status: "watching" }),
      row({ entity: "legacy_thing", column_name: "b", status: "trusted_clean", scan_rate: 8 }),
      row({ entity: "customer", column_name: "email", status: "watching" }),
    ];
    const actions = diffCensusForService("crm", [
      { entity: "customer", columns: [col("email")] },
    ], existing);
    const retired = actions.filter((a) => a.kind === "retire").map((a) => a.uuid);
    expect(retired).toContain(existing[0].uuid);
    expect(retired).toContain(existing[1].uuid);
    expect(retired).not.toContain(existing[2].uuid);
  });

  it("refresh is idempotent — unchanged census against synced state produces zero actions", () => {
    const existing = [
      row({ entity: "customer", column_name: "email", status: "confirmed_sensitive", suspected_type: "email_address", evidence_grade: "vocab-strong" }),
      row({ entity: "customer", column_name: "sort_order", status: "watching" }),
    ];
    const actions = diffCensusForService("crm", [
      { entity: "customer", columns: [col("email"), col("sort_order")] },
    ], existing);
    expect(actions).toEqual([]);
  });

  it("a service vanishing from the fleet (empty census) retires everything it owned", () => {
    const existing = [
      row({ entity: "customer", column_name: "email", status: "watching" }),
      row({ entity: "customer", column_name: "notes", status: "watching" }),
    ];
    const actions = diffCensusForService("crm", [], existing);
    expect(actions.filter((a) => a.kind === "retire")).toHaveLength(2);
  });

  it("personal_data WITHOUT secured still resolves protected — the fact implies the class", () => {
    // physical note: personal_data lives only inside FieldSecured — but the
    // catalog must never trust the wire blindly; either fact means protected.
    const v = classifyInitialState(col("email", { personal_data: true }));
    expect(v.status).toBe("resolved_protected");
  });
});

// ---------------------------------------------------------------------------
// 3. scan-plan composition — what the engine scans, per column
// ---------------------------------------------------------------------------

describe("composeScanPlan — the engine reading", () => {
  it("terminal columns are absent; live columns carry their current rate", () => {
    const states = [
      row({ entity: "customer", column_name: "email", status: "confirmed_sensitive", scan_rate: 1 }),
      row({ entity: "customer", column_name: "notes", status: "watching", scan_rate: 1 }),
      row({ entity: "customer", column_name: "city", status: "trusted_clean", scan_rate: 16 }),
      row({ entity: "customer", column_name: "tax_code", status: "resolved_protected", scan_rate: 1 }),
      row({ entity: "customer", column_name: "legacy", status: "resolved_exempt", scan_rate: 1 }),
    ];
    const plan = composeScanPlan(states);
    const byColumn = new Map(plan.map((p) => [p.column, p.scan_rate]));
    expect(byColumn.get("email")).toBe(1);
    expect(byColumn.get("notes")).toBe(1);
    expect(byColumn.get("city")).toBe(16);
    expect(byColumn.has("tax_code")).toBe(false);
    expect(byColumn.has("legacy")).toBe(false);
  });
});
