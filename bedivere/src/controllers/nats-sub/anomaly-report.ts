import { makeNatsRoutes, serviceLaneVerify, logger, runWithSession, getSharedConfig } from "@primebrick/sdk";
import { field, Filter } from "@primebrick/dal-pg";
import { SecurityAnomalyEntity } from "../../domain/entities/security_anomaly_entity.js";
import { z } from "zod";
import { ANOMALY_TYPES, ANOMALY_SEVERITIES } from "../../domain/entities/security_anomaly_entity.js";
import { SecurityAnomaliesService } from "../../modules/security/security-anomalies.service.js";
import { emitAnomalyFinding } from "../../modules/security/ocsf-finding.js";
import { actorSession } from "../../modules/shared/actor-session.js";

/**
 * `bedivere.anomaly.report` — the MACHINE door of the anomaly plane
 * (arch-security-detection-alerting-breach-response, design ratified R-D10):
 * the intake every detector fires into. Detectors live in the chokepoints
 * inside OTHER services (the export path is SDK code = inside every brick)
 * and NEVER write cross-schema — they publish here; bedivere alone owns
 * security_anomalies writes.
 *
 * Machine lane by declaration (`permissions: []` + serviceLaneVerify): the
 * sealed A7 envelope validated at transport IS the provenance proof — only
 * fabric key holders can produce one — exactly the herald.notify shape.
 *
 * The write rides the normal entity service inside an actorSession carrying
 * `system:<reporting service>` — so the audit chain records WHICH service
 * detected, while the anomaly row's own `actor` column carries the human
 * dimension (who exported). The entity-event emission is free-by-construction
 * (proven task 13): herald rules bind alarms with zero new machinery.
 */
const ANOMALY_REPORT_SUBJECT = "bedivere.anomaly.report";

export const AnomalyReportSchema = z.object({
  anomaly_type: z.enum(ANOMALY_TYPES).meta({
    description: "Closed-vocabulary anomaly discriminator — extension means adding a union member in code + redeploy, never a schema redesign.",
  }),
  severity: z.enum(ANOMALY_SEVERITIES).meta({
    description: "Error-plane aligned scale: LOW/MEDIUM/HIGH/CRITICAL.",
  }),
  evidence: z.record(z.string(), z.unknown()).meta({
    description: "Queryable references + dimensional non-PII snapshot: counts, windows, filter field names — never user data copies, never filter values.",
  }),
  actor: z.string().nullable().optional().meta({
    description: "Actor dimension when known — user uuid or machine identity of the fact under detection (e.g. who exported).",
  }),
  ip: z.string().max(45).nullable().optional().meta({
    description: "Source ip dimension of the fact (inet-width, IPv6 covered).",
  }),
  subject: z.string().nullable().optional().meta({
    description: "Targeted resource when distinct from actor — for mass-export the exported entity.",
  }),
  service_code: z.string().max(40).nullable().optional().meta({
    description: "Detecting service code — the chokepoint's home brick.",
  }),
  detected_at: z.iso.datetime().meta({
    description: "ISO instant of the detection fact — distinct from row creation.",
  }),
});
export const ANOMALY_REPORT_PAYLOAD_SCHEMA = z.toJSONSchema(AnomalyReportSchema);
export type AnomalyReportRequest = z.infer<typeof AnomalyReportSchema>;

/** Null-safe equality filter — SQL `= null` never matches, the DSL `IS`
 *  operator compiles the correct `IS NULL`. Dedup dimensions are nullable
 *  by contract (spraying carries no actor/subject, distributed bruteforce
 *  carries no single ip). */
function nullSafeEq(key: "ip" | "actor" | "subject", value: string | null) {
  return value === null
    ? Filter.fieldValue(field(SecurityAnomalyEntity, key as never), "IS", null)
    : Filter.fieldValue(field(SecurityAnomalyEntity, key as never), "=", value);
}

/** Dedup cooldown minutes from the SharedConfig plane — ext-json boundary
 *  doctrine: integers cross the fabric as bigint, convert with Number()
 *  at the boundary. Missing/invalid rows yield the ratified default 60.
 *  Exported for the wiring tests — the handler consumes it directly. */
export function resolveDedupMinutes(): number {
  const raw = getSharedConfig().security_anomaly_dedup_minutes;
  const value = typeof raw === "bigint" ? Number(raw) : raw;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  return 60;
}

/** The dedup lookup key — exported for the wiring tests. (anomaly_type,
 *  ip, actor, subject) exact-match within the cooldown window: the
 *  `subject` member is the strengthening ledgered in the plan — without
 *  it two attacks on two DIFFERENT targeted accounts would collapse
 *  into one row (a detection hole, not noise suppression). */
export function buildDedupFilters(
  report: { anomaly_type: string; ip?: string | null; actor?: string | null; subject?: string | null },
  since: Date,
) {
  return [
    Filter.fieldValue(field(SecurityAnomalyEntity, "anomaly_type" as never), "=", report.anomaly_type),
    nullSafeEq("ip", report.ip ?? null),
    nullSafeEq("actor", report.actor ?? null),
    nullSafeEq("subject", report.subject ?? null),
    Filter.fieldValue(field(SecurityAnomalyEntity, "created_at" as never), ">=", since),
  ];
}

export async function subscribeToAnomalyReports(
  service: SecurityAnomaliesService = new SecurityAnomaliesService(),
): Promise<void> {
  logger.info(`Subscribed to ${ANOMALY_REPORT_SUBJECT}`, { tags: ["nats-sub"] });
  await makeNatsRoutes<AnomalyReportRequest>(
    [
      {
        subject: ANOMALY_REPORT_SUBJECT,
        durable: true,
        queue: "bedivere",
        permissions: [], // `verify` replaces the user chain — service-only machine lane
        verify: serviceLaneVerify,
        payload_schema: {
          schema: ANOMALY_REPORT_PAYLOAD_SCHEMA,
          parse: (raw) => AnomalyReportSchema.parse(raw),
        },
        label_key: "bedivere.callable.anomaly_report.label",
        description_key: "bedivere.callable.anomaly_report.desc",
        handler: async ({ request }) => {
          logger.info(`Anomaly report received: ${request.anomaly_type} from ${request.service_code ?? "unknown"}`, {
            tags: ["nats-sub"],
          });
          // The detecting service is the audit actor of the write — the
          // row's own `actor` column keeps the human dimension instead.
          const detectingActor = `system:${request.service_code ?? "unknown"}`;
          return await runWithSession(actorSession(detectingActor), async () => {
            // Dedup anti-noise LATO INTAKE (ratified design, task 15): batch
            // detectors re-fire the same attack on every overlapping sweep —
            // the same (anomaly_type, ip, actor, subject) within the cooldown
            // is ONE anomaly, never a cascade. The key carries `subject` —
            // strengthening ledgered in the plan: without it two attacks on
            // two DIFFERENT targeted accounts would collapse into one row,
            // which is a detection hole, not noise suppression. Cooldown
            // tuning: `security_anomaly_dedup_minutes` shared config (seeded
            // fleet-wide by lancelot); missing/invalid rows fall back to the
            // ratified default 60 — noise suppression is never a security
            // gate, so the design default applies rather than fail-open.
            const dedupMinutes = resolveDedupMinutes();
            const since = new Date(Date.now() - dedupMinutes * 60_000);
            const duplicate = await service.exists({
              filters: buildDedupFilters(request, since),
            });
            if (duplicate) {
              logger.info(`Anomaly report deduplicated within cooldown: ${request.anomaly_type}`, {
                tags: ["nats-sub"],
              });
              return { uuid: null, deduplicated: true };
            }
            const created = await service.create({
              anomaly_type: request.anomaly_type,
              severity: request.severity,
              evidence: request.evidence,
              actor: request.actor ?? null,
              ip: request.ip ?? null,
              subject: request.subject ?? null,
              service_code: request.service_code ?? null,
              detected_at: new Date(request.detected_at),
            } as Record<string, unknown>);
            // SIEM emission (TASK 6, R-D6/R-D9): the durable internal write
            // above is the truth; this is the standard-first downstream copy —
            // OCSF Detection Finding over the OTLP logs pipeline. Fires ONLY
            // on real creation: the dedup branch above never re-emits — the
            // SIEM inherits the identical anti-noise semantics as the store.
            // Fire-and-forget by construction: emission failure can never
            // break the intake (it is already durable here).
            emitAnomalyFinding({
              uuid: (created as { uuid?: string }).uuid ?? "",
              anomaly_type: request.anomaly_type,
              severity: request.severity,
              evidence: request.evidence,
              actor: request.actor ?? null,
              ip: request.ip ?? null,
              subject: request.subject ?? null,
              service_code: request.service_code ?? null,
              detected_at: new Date(request.detected_at),
            });
            return { uuid: (created as { uuid?: string }).uuid ?? null };
          });
        },
      },
    ],
    { serviceCode: "bedivere" },
  );
}
