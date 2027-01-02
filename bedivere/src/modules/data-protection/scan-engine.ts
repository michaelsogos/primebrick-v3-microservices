/**
 * scan-engine — the PURE heart of the privacy scan engine (M-DP.4).
 *
 * Three composable pieces, no I/O anywhere:
 *
 *   extractScanUnits   — the honest physics of WHAT gets scanned: only the
 *                        columns a write actually changed (delta keys on
 *                        update, after keys on create/duplicate/restore),
 *                        only columns the catalog plan watches, only writes
 *                        the stateless sampling admits. Bulk actions are
 *                        never content-checked (user ratification — they
 *                        are thin by contract); delete/purge carry no new
 *                        content. Columns absent from `after` are never
 *                        scanned: absence is what protection looks like —
 *                        secured columns never enter the event stream.
 *
 *   scanValueTypes     — the format battery over every string leaf of the
 *                        value (jsonb recursion included — the sprawl net).
 *
 *   composeScanOutcome — one anomaly draft per hit type, each carrying ONE
 *                        precise dp_type and zero user values: references
 *                        only (the event uuid is the queryable drill-down).
 *                        "Never generic sensitive field" is enforcement,
 *                        and "never copy user data into evidence" is too.
 *
 * The intake callable (scan-intake) and the state persistence are thin
 * adaptation over these functions — every decision that matters lives here.
 */

import { DATA_PROTECTION_TYPES, scanStringValue, walkStringLeaves } from "./vocabulary.js";
import { shouldScan } from "./scan-state-machine.js";

// ---------------------------------------------------------------------------
// Wire shapes — structural mirror of the entity-event contract
// (sdk/src/nats/entity-events.ts). The wire is the real contract; the
// scanner only needs the sections it reads.
// ---------------------------------------------------------------------------

export interface EntityEventPayload {
  event: {
    schema: number;
    service: string;
    subject: string;
    emitted_at: string;
    emitted_by: string;
    action: string;
    entity: string;
    uuid: string;
    version?: number | bigint;
  };
  entity_diff: {
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
    delta: Record<string, { old: unknown; new: unknown }> | null;
  };
  entities?: { batch: string; uuids: string[] };
}

export interface ScanPlanEntry {
  column: string;
  scan_rate: number;
}

export interface ScanUnit {
  column: string;
  value: unknown;
  scan_rate: number;
}

// ---------------------------------------------------------------------------
// 1. scan-set extraction
// ---------------------------------------------------------------------------

/**
 * Actions whose payload carries NEW content into the world. `duplicate`
 * and `restore` reintroduce content and must scan. `bulk_*` are ratified
 * never-content-checked (thin by contract); `delete`/`purge` remove, never
 * add. The discriminator is the ACTION, never the `entities` section —
 * deferred-tx commit drains carry `entities.batch` too and ARE plain writes.
 */
const SCANNED_ACTIONS = new Set(["create", "update", "duplicate", "restore"]);

export function extractScanUnits(payload: EntityEventPayload, plan: ScanPlanEntry[]): ScanUnit[] {
  if (!SCANNED_ACTIONS.has(payload.event.action)) return [];
  const after = payload.entity_diff?.after ?? null;
  if (!after) return [];

  const delta = payload.entity_diff?.delta ?? null;
  // update scans only what actually changed — an untouched column carries
  // nothing new to verify, and the graduation streak then honestly means
  // "clean scans of real changes". Absent delta degrades to after keys:
  // a defensive skip would silently blind the scan.
  const candidateKeys =
    payload.event.action === "update" && delta ? Object.keys(delta) : Object.keys(after);

  const uuid = payload.event.uuid;
  const units: ScanUnit[] = [];
  for (const entry of plan) {
    if (!candidateKeys.includes(entry.column)) continue;
    // Absent from after = protected (secured columns never enter the
    // stream) or non-existent — never scanned, by construction.
    if (!(entry.column in after)) continue;
    if (!shouldScan(uuid, entry.scan_rate)) continue;
    units.push({ column: entry.column, value: after[entry.column], scan_rate: entry.scan_rate });
  }
  return units;
}

// ---------------------------------------------------------------------------
// 2. content scan execution
// ---------------------------------------------------------------------------

/**
 * Scan one value against the format battery. Every string leaf counts —
 * a jsonb blob carrying an email two levels deep is the sprawl the net
 * exists for. Returns the distinct hit type_ids, order of first appearance
 * (deterministic: leaves walk in object order, types in vocabulary order).
 */
export function scanValueTypes(value: unknown): string[] {
  const hits: string[] = [];
  for (const leaf of walkStringLeaves(value)) {
    for (const type_id of scanStringValue(leaf)) {
      if (!hits.includes(type_id)) hits.push(type_id);
    }
  }
  return hits;
}

// ---------------------------------------------------------------------------
// 3. outcome composition
// ---------------------------------------------------------------------------

export type AnomalySeverity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export interface ScanAnomalyDraft {
  dp_type: string;
  severity: AnomalySeverity;
  /** The precise locator — `<service>.<entity>.<column>#<dp_type>`: dedup
   *  per type-in-column falls out of the intake's subject dimension. */
  subject: string;
  evidence: {
    service: string;
    entity: string;
    column: string;
    dp_type: string;
    evidence_grade: "content-confirmed";
    event_uuid: string;
    scan_rate_at_hit: number;
  };
}

export interface ScanOutcomeContext {
  service: string;
  entity: string;
  eventUuid: string;
}

export interface ScanOutcome {
  anomalies: ScanAnomalyDraft[];
}

/** severity_weight 1-2 → LOW, 3 → MEDIUM, 4 → HIGH, 5 → CRITICAL. The weight
 *  lives in the vocabulary (art.9/SPI/credentials weigh more) — the anomaly
 *  severity is derived, never hand-picked per finding. */
export function severityForDpType(typeId: string): AnomalySeverity {
  const type = DATA_PROTECTION_TYPES.find((t) => t.type_id === typeId);
  const weight = type?.severity_weight ?? 3;
  if (weight <= 2) return "LOW";
  if (weight === 3) return "MEDIUM";
  if (weight === 4) return "HIGH";
  return "CRITICAL";
}

export function anomalySubjectFor(service: string, entity: string, column: string, dpType: string): string {
  return `${service}.${entity}.${column}#${dpType}`;
}

/**
 * Compose the outcome of scanning one column: one anomaly draft per hit
 * type — two types in one column are two distinct findings, each with its
 * own lifecycle (user ratification). The evidence is references only:
 * entity/column/type/event-uuid — the matched VALUE is user data and never
 * crosses into evidence, not even redacted (the doctrine is enforcement).
 */
export function composeScanOutcome(
  ctx: ScanOutcomeContext,
  unit: ScanUnit,
  hitTypes: string[],
): ScanOutcome {
  return {
    anomalies: hitTypes.map((dp_type) => ({
      dp_type,
      severity: severityForDpType(dp_type),
      subject: anomalySubjectFor(ctx.service, ctx.entity, unit.column, dp_type),
      evidence: {
        service: ctx.service,
        entity: ctx.entity,
        column: unit.column,
        dp_type,
        evidence_grade: "content-confirmed",
        event_uuid: ctx.eventUuid,
        scan_rate_at_hit: unit.scan_rate,
      },
    })),
  };
}
