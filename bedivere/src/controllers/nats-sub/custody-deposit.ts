import { makeNatsRoutes, serviceLaneVerify, logger, runWithSession } from "@primebrick/sdk";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ComplianceArtifactsService } from "../../modules/compliance/compliance-artifacts.service.js";
import { ConfigEntriesService } from "../../modules/config-entries/config-entries.service.js";
import { AvalonFileClient } from "../../services/avalon-file-client.js";
import { actorSession } from "../../modules/shared/actor-session.js";

/**
 * `bedivere.custody.deposit` — the MACHINE door of the compliance custody
 * plane (arch-compliance-center-document-generation P6, ratifiche utente
 * D1-A/D2-A 2026-12-26: bedivere is the conformity home; compliance-class
 * documents carry DUAL custody — user copy in Downloads unchanged, archive
 * copy here). Blaise publishes after delivering a compliance-class
 * generation; bedivere alone owns compliance_artifacts writes.
 *
 * Why bytes ride the payload: avalon enforcement is physical — the machine
 * bytepath derives `protected-<signer>` from the verified caller, so blaise
 * CANNOT deposit into protected-bedivere and bedivere CANNOT read
 * protected-blaise (cross-brick probes are existence-hiding by
 * construction). The custodian must receive the bytes to custody them —
 * there is no indirect path, and that is the design's strength, not a
 * limitation. Transport cap: NATS max_payload (1MB default) ⇒ artifact cap
 * ~700KB base64 — blaise pre-checks and marks custody_state='failed' LOUD
 * on the generation log instead of publishing, so an oversize artifact is
 * a visible fact, never silent loss.
 *
 * Machine lane by declaration (`permissions: []` + serviceLaneVerify): the
 * sealed envelope validated at transport IS the provenance proof — only
 * fabric key holders can produce one — exactly the anomaly-report shape.
 *
 * Integrity is verified AT INTAKE: the declared sha256 must match the
 * received bytes or the deposit refuses loudly (throw ⇒ durable redelivery
 * never masks corruption — a mismatch never becomes a row).
 */
const CUSTODY_DEPOSIT_SUBJECT = "bedivere.custody.deposit";

export const CustodyDepositSchema = z.object({
  generation_log_uuid: z.string().uuid().meta({
    description: "The blaise generation_log row this artifact was born from — queryable cross-schema evidence, never a FK.",
  }),
  template_code: z.string().max(120).meta({
    description: "Template that produced the document — evidentiary string.",
  }),
  document_class: z.string().max(40).default("compliance").meta({
    description: "Document class of the custody — closed vocabulary in code, slice-1 carries only 'compliance'.",
  }),
  requester_user_uuid: z.string().uuid().nullable().optional().meta({
    description: "The human who requested the generation — the archive is org-class custody, the requester dimension stays evidence.",
  }),
  file_name: z.string().meta({
    description: "The original file name the requester received — evidence continuity between user copy and archive copy.",
  }),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).meta({
    description: "SHA-256 hex of the artifact bytes — verified at intake, mismatch refuses loudly.",
  }),
  bytes_base64: z.string().meta({
    description: "The artifact bytes, base64 — transport-only presence: they land in avalon protected-bedivere and never persist in the message plane.",
  }),
  generated_at: z.iso.datetime().meta({
    description: "ISO instant the generation completed — distinct from custody intake time.",
  }),
});
export const CUSTODY_DEPOSIT_PAYLOAD_SCHEMA = z.toJSONSchema(CustodyDepositSchema);
export type CustodyDepositRequest = z.infer<typeof CustodyDepositSchema>;

/** The in-drive custody layout — compliance-archive/<template>/<file>.
 *  Versioning is avalon's own: same key = new version of the same object,
 *  the archive regenerations chain naturally. */
export function custodyKeyOf(templateCode: string, fileName: string): string {
  return `compliance-archive/${templateCode}/${fileName}`;
}

export async function subscribeToCustodyDeposits(
  service: ComplianceArtifactsService = new ComplianceArtifactsService(),
): Promise<void> {
  logger.info(`Subscribed to ${CUSTODY_DEPOSIT_SUBJECT}`, { tags: ["nats-sub"] });
  await makeNatsRoutes<CustodyDepositRequest>(
    [
      {
        subject: CUSTODY_DEPOSIT_SUBJECT,
        durable: true,
        queue: "bedivere",
        permissions: [], // `verify` replaces the user chain — service-only machine lane
        verify: serviceLaneVerify,
        payload_schema: {
          schema: CUSTODY_DEPOSIT_PAYLOAD_SCHEMA,
          parse: (raw) => CustodyDepositSchema.parse(raw),
        },
        label_key: "bedivere.callable.custody_deposit.label",
        description_key: "bedivere.callable.custody_deposit.desc",
        handler: async ({ request }) => {
          logger.info(`Custody deposit received: ${request.template_code} for generation ${request.generation_log_uuid}`, {
            tags: ["nats-sub"],
          });
          const bytes = Buffer.from(request.bytes_base64, "base64");
          const actualSha = createHash("sha256").update(bytes).digest("hex");
          if (actualSha !== request.sha256) {
            // Integrity mismatch is never a row and never a retry loop
            // forensics: loud throw, the durable redelivery cannot mask it
            // because the mismatch is deterministic — ops reads the failure
            // in the service log, exactly where transport failures live.
            throw new Error(
              `custody deposit integrity mismatch for generation ${request.generation_log_uuid}: declared ${request.sha256} != received ${actualSha}`,
            );
          }
          const depositingActor = "system:bedivere";
          return await runWithSession(actorSession(depositingActor), async () => {
            const config = new ConfigEntriesService();
            const baseUrl = await config.configValue("avalon_base_url");
            if (!baseUrl) {
              throw new Error("avalon_base_url config missing in bedivere — custody deposit impossible, loud failure never silent loss");
            }
            const files = new AvalonFileClient(baseUrl);
            const key = custodyKeyOf(request.template_code, request.file_name);
            const uploaded = await files.uploadBytes(key, bytes, "application/pdf");
            // The custody row is written ONLY after the avalon deposit
            // succeeded — never a partial truth. The audit chain stamps
            // system:bedivere through the actorSession.
            const created = await service.create({
              generation_log_uuid: request.generation_log_uuid,
              template_code: request.template_code,
              document_class: request.document_class,
              requester_user_uuid: request.requester_user_uuid ?? null,
              object_uuid: uploaded.object_uuid,
              file_path: key,
              sha256: request.sha256,
              bytes: BigInt(bytes.length),
              file_name: request.file_name,
              generated_at: new Date(request.generated_at),
            } as Record<string, unknown>);
            logger.info(`Custody archived: ${request.file_name} → ${key} (${bytes.length} bytes)`, { tags: ["nats-sub"] });
            return { uuid: (created as { uuid?: string }).uuid ?? null, object_uuid: uploaded.object_uuid };
          });
        },
      },
    ],
    { serviceCode: "bedivere" },
  );
}
