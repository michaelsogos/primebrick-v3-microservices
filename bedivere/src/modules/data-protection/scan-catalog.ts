/**
 * scan-catalog — the pure composition logic of the federated scan catalog.
 *
 * Ratified design (ledger M-DP.3c 2027-01-04): ONE persisted table carries
 * only non-derivable truth (machine state, graduation physics, operator
 * exemption). Census facts are never copied — they recompose at every
 * refresh from service_registry.endpoints.data_inventory. These functions
 * are the decision core; the service is thin db/transport adaptation.
 *
 * Physics ratified:
 * - declared truth wins always — protected or exempt columns never scan;
 * - strong suspicion (vocab-strong / pg-hint) confirms at discovery because
 *   for semantic types the name IS the maximum evidence the machine can
 *   ever have, and for format types a strong name is structural truth;
 * - weak suspicion (the bare `name` doctrine) never fires — watching with
 *   the suspicion recorded;
 * - losing a declaration rewatches fresh — the automatic reactivation;
 * - physical truth beats organizational: an operator-exempt column promoted
 *   by real protection becomes resolved_protected;
 * - retirement is soft — spegniamo, mai distruggiamo.
 */

import { classifyColumnStatic } from "./vocabulary.js";
import type { ScanStatus } from "./scan-state-machine.js";

// ---------------------------------------------------------------------------
// shapes
// ---------------------------------------------------------------------------

/** The wire facts of one column in the federated `endpoints.data_inventory`
 *  census — sparse by contract (absent means false). */
export interface CensusColumnFacts {
  name: string;
  pg_type?: string;
  secured?: boolean;
  personal_data?: boolean;
  write_only?: boolean;
  privacy_opt_out?: { reason: string };
}

export type EvidenceGrade = "vocab-strong" | "vocab-weak" | "pg-hint" | "content-confirmed";

/** The minimal persisted row shape the pure logic reads — the entity adds
 *  audit/graduation fields the diff never needs. */
export interface ScanCatalogRow {
  uuid: string;
  service_code: string;
  entity: string;
  column_name: string;
  status: ScanStatus;
  suspected_type: string | null;
  evidence_grade: EvidenceGrade | null;
  scan_rate: number;
}

export interface InitialClassification {
  status: ScanStatus;
  suspected_type: string | null;
  evidence_grade: EvidenceGrade | null;
}

export type CatalogAction =
  | { kind: "insert"; service_code: string; entity: string; column: string; init: InitialClassification }
  | { kind: "resolve"; uuid: string; to: "resolved_protected" | "resolved_optout" }
  | { kind: "rewatch"; uuid: string; init: InitialClassification }
  | { kind: "retire"; uuid: string };

// ---------------------------------------------------------------------------
// 1. initial-state classification — the 5-way discovery verdict
// ---------------------------------------------------------------------------

/** Classify a newly discovered column. Declared truth is evaluated BEFORE
 *  the vocabulary because protection/exemption are machine facts, never
 *  overridden by heuristics — and either of `secured`/`personal_data` means
 *  protected, because the catalog never trusts the wire to be well-formed
 *  beyond what the enrollment gate proved. */
export function classifyInitialState(facts: CensusColumnFacts): InitialClassification {
  if (facts.secured === true || facts.personal_data === true) {
    return { status: "resolved_protected", suspected_type: null, evidence_grade: null };
  }
  if (facts.privacy_opt_out !== undefined) {
    return { status: "resolved_optout", suspected_type: null, evidence_grade: null };
  }

  const verdict = classifyColumnStatic({
    column: facts.name,
    pg_type: facts.pg_type ?? "",
    declared: {},
  });

  if (verdict.outcome === "suspect") {
    if (verdict.evidence === "vocab-weak") {
      // the products.name doctrine — recorded, never firing
      return { status: "watching", suspected_type: verdict.type_id, evidence_grade: "vocab-weak" };
    }
    return { status: "confirmed_sensitive", suspected_type: verdict.type_id, evidence_grade: verdict.evidence };
  }

  return { status: "watching", suspected_type: null, evidence_grade: null };
}

// ---------------------------------------------------------------------------
// 2. census diff — the refresh transitions
// ---------------------------------------------------------------------------

const TERMINAL_RESOLVED: readonly ScanStatus[] = ["resolved_protected", "resolved_optout", "resolved_exempt"];

/** Diff one service's federated census against the persisted scan states
 *  the catalog holds for it. Idempotent by construction: a refresh that
 *  changes nothing produces zero actions. The operator exemption is the
 *  one resolution the census cannot see — it holds unless physical
 *  protection arrives to supersede it. */
export function diffCensusForService(
  serviceCode: string,
  censusEntities: { entity: string; columns: CensusColumnFacts[] }[],
  existing: ScanCatalogRow[],
): CatalogAction[] {
  const actions: CatalogAction[] = [];
  const censusKeys = new Set<string>();

  for (const ent of censusEntities) {
    for (const c of ent.columns) {
      censusKeys.add(`${ent.entity}.${c.name}`);
      const row = existing.find((r) => r.entity === ent.entity && r.column_name === c.name);
      const protectedNow = c.secured === true || c.personal_data === true;
      const optOutNow = c.privacy_opt_out !== undefined;

      if (!row) {
        actions.push({
          kind: "insert",
          service_code: serviceCode,
          entity: ent.entity,
          column: c.name,
          init: classifyInitialState(c),
        });
        continue;
      }

      if (row.status === "resolved_protected") {
        // the declaration is the only thing keeping it closed — losing it
        // reopens, and the rewatch carries the fresh classification: a
        // strong-named column losing protection is immediately suspect
        // again, never a neutral watcher
        if (!protectedNow) actions.push({ kind: "rewatch", uuid: row.uuid, init: classifyInitialState(c) });
        continue;
      }
      if (row.status === "resolved_optout") {
        if (protectedNow) actions.push({ kind: "resolve", uuid: row.uuid, to: "resolved_protected" });
        else if (!optOutNow) actions.push({ kind: "rewatch", uuid: row.uuid, init: classifyInitialState(c) });
        continue;
      }
      if (row.status === "resolved_exempt") {
        // operator truth holds — except against physical protection, which wins
        if (protectedNow) actions.push({ kind: "resolve", uuid: row.uuid, to: "resolved_protected" });
        continue;
      }

      // live states — the cure can arrive at any moment
      if (protectedNow) {
        actions.push({ kind: "resolve", uuid: row.uuid, to: "resolved_protected" });
        continue;
      }
      if (optOutNow) {
        actions.push({ kind: "resolve", uuid: row.uuid, to: "resolved_optout" });
        continue;
      }
      // unchanged live column — no action: refresh idempotency.
      // Known limitation (ledgered): mid-life pg_type alteration does not
      // reclassify the static suspicion — schema evolution rare enough that
      // the content scan remains the net.
    }
  }

  // whatever the census no longer carries retires — soft, never destructive
  for (const r of existing) {
    if (!censusKeys.has(`${r.entity}.${r.column_name}`)) {
      actions.push({ kind: "retire", uuid: r.uuid });
    }
  }

  return actions;
}

// ---------------------------------------------------------------------------
// 3. scan-plan composition — what the engine scans
// ---------------------------------------------------------------------------

/** The per-column scan plan the engine consumes: terminal columns are
 *  absent by construction (never scanned, never even evaluated), live
 *  columns carry their current graduation rate — the stateless sampling
 *  denominator of shouldScan(). */
export function composeScanPlan(
  states: Pick<ScanCatalogRow, "column_name" | "status" | "scan_rate">[],
): { column: string; scan_rate: number }[] {
  return states
    .filter((s) => !TERMINAL_RESOLVED.includes(s.status))
    .map((s) => ({ column: s.column_name, scan_rate: s.scan_rate }));
}
