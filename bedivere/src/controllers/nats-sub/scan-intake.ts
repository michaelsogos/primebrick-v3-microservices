/**
 * `bedivere.scan.intake` — the scan engine intake callable (M-DP.4).
 *
 * ONE callable for the whole fleet: every scan trigger
 * (`bedivere.scan.<service>.<entity>` — event-sourced on
 * `events.<service>.<entity>.>`, run_as system, no payload map) forwards
 * its entity event here verbatim through the jobs machinery. The event
 * self-describes service/entity — the intake needs nothing else.
 *
 * Machine lane by declaration (`permissions: []` + serviceLaneVerify) —
 * exactly the `bedivere.anomaly.report` shape: only fabric key holders can
 * produce the sealed envelope, and the jobs trampoline republishes inside
 * the same trust plane.
 *
 * The handler is thin adaptation over the pure engine (scan-engine.ts):
 *   1. cheap action gate — non-writing actions never even read the catalog;
 *   2. the scan plan from the catalog states (never fabricated — a column
 *      with no state row is a column the catalog has not converged yet,
 *      and the refresh sweep is the convergence);
 *   3. extractScanUnits → scanValueTypes → the format battery;
 *   4. graduation physics persisted per scanned column
 *      (transitionScanState — writes_seen/consecutive_clean/rate/status);
 *   5. hits emit typed anomalies with the intake dedup shape — one precise
 *      dp_type per finding, zero user values, OCSF copy downstream.
 *
 * Failure posture: state-write races (concurrent events on the same column)
 * are caught per column and logged — a statistical scanner tolerates one
 * lost outcome; it must NEVER reject the handler into a redelivery loop.
 */
import { makeNatsRoutes, serviceLaneVerify, logger, runWithSession } from "@primebrick/sdk";
import { z } from "zod";
import { ScanCatalogService } from "../../modules/data-protection/scan-catalog.service.js";
import { SecurityAnomaliesService } from "../../modules/security/security-anomalies.service.js";
import { composeScanPlan } from "../../modules/data-protection/scan-catalog.js";
import { transitionScanState, type ScanState, type ScanStatus } from "../../modules/data-protection/scan-state-machine.js";
import {
  extractScanUnits,
  scanValueTypes,
  composeScanOutcome,
  type EntityEventPayload,
} from "../../modules/data-protection/scan-engine.js";
import { buildDedupFilters, resolveDedupMinutes } from "./anomaly-report.js";
import { emitAnomalyFinding } from "../../modules/security/ocsf-finding.js";
import { actorSession } from "../../modules/shared/actor-session.js";

const SCAN_INTAKE_SUBJECT = "bedivere.scan.intake";

/** Owning entity surfaces — module-scope (I/O-free ctor, lazy DAL). */
const catalog = new ScanCatalogService();
const anomalies = new SecurityAnomaliesService();

/**
 * Loose wire validation — the contract is structural: the envelope fields
 * the engine reads, the diff sections as open records. Values are unknown
 * by nature (any column content, ext-json decoded — bigints pass through).
 */
const ScanEventSchema = z
  .object({
    event: z
      .object({
        action: z.string(),
        entity: z.string(),
        uuid: z.string().uuid(),
        service: z.string(),
      })
      .passthrough(),
    entity_diff: z
      .object({
        before: z.record(z.string(), z.unknown()).nullable(),
        after: z.record(z.string(), z.unknown()).nullable(),
        // wire reality measured on the real fleet (M-DP.4 proof): delta entries
        // may lack `old` entirely — the extraction only ever reads the KEY SET,
        // never the entry shape, so the honest schema is unknown-valued.
        delta: z.record(z.string(), z.unknown()).nullable(),
      })
      .passthrough(),
    entities: z.object({ batch: z.string().uuid(), uuids: z.array(z.string().uuid()) }).passthrough().optional(),
  })
  .passthrough();

/** Actions whose payload carries new content — mirrored from the pure
 *  engine; the cheap gate exists so delete/bulk traffic never pays even
 *  the catalog read. extractScanUnits re-checks regardless (defense in
 *  depth is free here). */
const SCANNED_ACTIONS = new Set(["create", "update", "duplicate", "restore"]);

function rowToScanState(row: Record<string, unknown>): ScanState {
  return {
    status: row.status as ScanStatus,
    scan_rate: Number(row.scan_rate),
    consecutive_clean: Number(row.consecutive_clean),
    // ext-json boundary doctrine: int8 hydrates as bigint, the pure machine
    // counts in number — convert at the boundary, magnitudes are scan counts
    // and never approach MAX_SAFE_INTEGER.
    writes_seen: typeof row.writes_seen === "bigint" ? Number(row.writes_seen) : Number(row.writes_seen ?? 0),
    hits: Number(row.hits ?? 0),
  };
}

export async function subscribeToScanIntake(): Promise<void> {
  logger.info(`Subscribed to ${SCAN_INTAKE_SUBJECT}`, { tags: ["nats-sub"] });
  await makeNatsRoutes<z.infer<typeof ScanEventSchema>>(
    [
      {
        subject: SCAN_INTAKE_SUBJECT,
        durable: true,
        queue: "bedivere",
        permissions: [], // machine lane — verify replaces the user chain
        verify: serviceLaneVerify,
        payload_schema: {
          schema: z.toJSONSchema(ScanEventSchema),
          parse: (raw) => ScanEventSchema.parse(raw),
        },
        label_key: "bedivere.callable.scan_intake.label",
        description_key: "bedivere.callable.scan_intake.desc",
        handler: async ({ request }) => {
          const payload = request as unknown as EntityEventPayload;
          const { action, entity, uuid: eventUuid, service: serviceCode } = payload.event;

          if (!SCANNED_ACTIONS.has(action)) {
            return { scanned: 0, hits: 0, skipped: "action" };
          }

          return await runWithSession(actorSession("system:bedivere"), async () => {
            const rows = await catalog.scanStatesForEntity(serviceCode, entity);
            const plan = composeScanPlan(
              rows.map((row) => ({
                column_name: String(row.column_name),
                status: row.status as never,
                scan_rate: Number(row.scan_rate),
              })),
            );
            if (plan.length === 0) {
              // Race window — the trigger converges before the catalog does.
              // The refresh sweep closes it; the writes are not lost truth,
              // they are not-yet-watched columns.
              return { scanned: 0, hits: 0, skipped: "no-plan" };
            }

            const units = extractScanUnits(payload, plan);
            if (units.length === 0) {
              return { scanned: 0, hits: 0, skipped: "sampling-or-unchanged" };
            }

            const stateByColumn = new Map(rows.map((row) => [String(row.column_name), row]));
            let hitCount = 0;

            for (const unit of units) {
              const hitTypes = scanValueTypes(unit.value);
              const hit = hitTypes.length > 0;
              const row = stateByColumn.get(unit.column);
              if (!row) continue; // column graduated terminal between plan read and now — never fabricated

              // ── graduation physics persisted — failure-tolerant per column ──
              try {
                const current = rowToScanState(row);
                const next = transitionScanState(current, { hit });
                await catalog.update(String(row.uuid), {
                  status: next.status,
                  scan_rate: next.scan_rate,
                  consecutive_clean: next.consecutive_clean,
                  writes_seen: next.writes_seen,
                  hits: next.hits,
                  last_scan_at: new Date(),
                  ...(hit
                    ? {
                        last_hit_at: new Date(),
                        suspected_type: hitTypes[0],
                        evidence_grade: "content-confirmed",
                      }
                    : {}),
                  version: typeof row.version === "bigint" ? row.version : BigInt(String(row.version)),
                });
              } catch (err) {
                // A racing concurrent scan of the same column loses this
                // outcome — statistical noise, never a redelivery loop.
                logger.warn(
                  `scan outcome write lost for ${serviceCode}.${entity}.${unit.column}: ${err instanceof Error ? err.message : err}`,
                  { tags: ["data-protection"] },
                );
              }

              if (!hit) continue;
              hitCount += hitTypes.length;

              // ── typed anomaly emission — one precise dp_type per finding ──
              const outcome = composeScanOutcome(
                { service: serviceCode, entity, eventUuid },
                unit,
                hitTypes,
              );
              // The writer dimension lives in evidence, never in the dedup
              // key: the finding is locational (this column carries this
              // type), not actor-specific — two writers hitting the same
              // column are ONE finding, not two.
              const after = payload.entity_diff?.after ?? {};
              const writer = (after.updated_by ?? after.created_by ?? null) as string | null;

              for (const draft of outcome.anomalies) {
                try {
                  const dedupMinutes = resolveDedupMinutes();
                  const since = new Date(Date.now() - dedupMinutes * 60_000);
                  const duplicate = await anomalies.exists({
                    filters: buildDedupFilters(
                      {
                        anomaly_type: "UNPROTECTED_SENSITIVE_DATA",
                        ip: null,
                        actor: null,
                        subject: draft.subject,
                      },
                      since,
                    ),
                  });
                  if (duplicate) continue;

                  const evidence = { ...draft.evidence, writer_actor: writer };
                  const created = await anomalies.create({
                    anomaly_type: "UNPROTECTED_SENSITIVE_DATA",
                    severity: draft.severity,
                    evidence,
                    actor: null,
                    ip: null,
                    subject: draft.subject,
                    service_code: "bedivere",
                    detected_at: new Date(),
                  } as Record<string, unknown>);
                  emitAnomalyFinding({
                    uuid: (created as { uuid?: string }).uuid ?? "",
                    anomaly_type: "UNPROTECTED_SENSITIVE_DATA",
                    severity: draft.severity,
                    evidence,
                    actor: null,
                    ip: null,
                    subject: draft.subject,
                    service_code: "bedivere",
                    detected_at: new Date(),
                  });
                } catch (err) {
                  logger.error(
                    `scan anomaly emission failed for ${draft.subject}: ${err instanceof Error ? err.message : err}`,
                    { tags: ["data-protection"] },
                  );
                }
              }
            }

            if (hitCount > 0) {
              logger.info(
                `scan intake: ${hitCount} typed hit(s) in ${serviceCode}.${entity} — states confirmed, anomalies emitted`,
                { tags: ["data-protection"] },
              );
            }
            return { scanned: units.length, hits: hitCount };
          });
        },
      },
    ],
    { serviceCode: "bedivere" },
  );
}
