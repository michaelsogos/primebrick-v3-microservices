import { makeNatsRoutes, serviceLaneVerify, logger, runWithSession } from "@primebrick/sdk";
import { z } from "zod";
import { ANOMALY_TYPES, ANOMALY_SEVERITIES } from "../../domain/entities/security_anomaly_entity.js";
import { SecurityAnomaliesService } from "../../modules/security/security-anomalies.service.js";
import { actorSession } from "../../db/entity-repo.js";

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
            return { uuid: (created as { uuid?: string }).uuid ?? null };
          });
        },
      },
    ],
    { serviceCode: "bedivere" },
  );
}
