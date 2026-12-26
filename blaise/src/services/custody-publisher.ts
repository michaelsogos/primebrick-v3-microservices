/**
 * custody-publisher — the emission side of the compliance dual custody
 * (P6, ratifiche utente D1-A/D2-A 2026-12-26). After a compliance-class
 * generation is delivered, blaise publishes the artifact to bedivere's
 * machine door `bedivere.custody.deposit` — the custodian deposits the
 * archive copy in its own protected drive (avalon enforcement makes any
 * indirect path physically impossible: blaise can never write
 * protected-bedivere, bedivere can never read protected-blaise — the bytes
 * must travel, and the durable queue is the dormancy-safe transport).
 *
 * THE TRANSPORT CAP IS A LOUD FACT, NEVER SILENT LOSS: NATS max_payload
 * (1MB default) bounds the durable envelope — base64 inflation plus the
 * metadata frame puts the honest artifact cap at CAP_BYTES below. An
 * oversize artifact is NOT published (it would be rejected at transport
 * anyway); instead the generation log is marked custody_state='failed' —
 * visible in the generation surface, operable, never silent. The cap is
 * declared in the plan; artifacts beyond it are a slice-future redesign,
 * not a hidden degradation.
 *
 * Fire-and-forget by design — same semantics as the delivery notifier:
 * the user copy is already delivered truth; custody emission failure marks
 * custody_state='failed' loudly but never fails the generation.
 */
import { NatsClient, logger, systemAuthUser, buildNatsAuthHeaders, getAuthConfig } from "@primebrick/sdk";
import { createHash } from "node:crypto";

export const CUSTODY_DEPOSIT_SUBJECT = "bedivere.custody.deposit";

/** Honest artifact cap: 1MB transport envelope, base64 inflation 4/3,
 *  metadata frame margin — 700KB raw bytes. The measured Art. 30 registry
 *  is 38KB (5% of cap). */
export const CUSTODY_CAP_BYTES = 700 * 1024;

export interface CustodyEmission {
  generation_log_uuid: string;
  template_code: string;
  document_class: string;
  requester_user_uuid: string | null;
  file_name: string;
  pdfBytes: Buffer;
  generated_at: Date;
}

/** Publish the custody deposit. NEVER throws: every outcome lands on the
 *  generation log custody_state — 'emitted' or 'failed' — the loud channel
 *  is the whole point of the design. `markState` is the caller-wired log
 *  updater (the worker's updateLog closure or the probe's own). */
export async function publishCustodyDeposit(
  input: CustodyEmission,
  markState: (state: "emitted" | "failed") => Promise<void>,
): Promise<"emitted" | "failed"> {
  try {
    if (input.pdfBytes.length > CUSTODY_CAP_BYTES) {
      logger.warn(
        `custody deposit oversize for generation ${input.generation_log_uuid}: ${input.pdfBytes.length} bytes > cap ${CUSTODY_CAP_BYTES} — NOT published, custody_state=failed LOUD (P6 cap ratified in plan)`,
        { tags: ["custody-publisher"] },
      );
      await markState("failed");
      return "failed";
    }
    if (!NatsClient.isConnected()) {
      logger.warn("NATS disconnected — custody deposit skipped, custody_state=failed", { tags: ["custody-publisher"] });
      await markState("failed");
      return "failed";
    }
    const sha256 = createHash("sha256").update(input.pdfBytes).digest("hex");
    const request = {
      generation_log_uuid: input.generation_log_uuid,
      template_code: input.template_code,
      document_class: input.document_class,
      requester_user_uuid: input.requester_user_uuid,
      file_name: input.file_name,
      sha256,
      bytes_base64: input.pdfBytes.toString("base64"),
      generated_at: input.generated_at.toISOString(),
    };
    const authHeaders = buildNatsAuthHeaders(systemAuthUser("system:blaise"), await getAuthConfig());
    await NatsClient.publish(CUSTODY_DEPOSIT_SUBJECT, request, authHeaders);
    await markState("emitted");
    logger.info(`custody deposit published for generation ${input.generation_log_uuid} (${input.pdfBytes.length} bytes, sha ${sha256.slice(0, 12)}…)`, {
      tags: ["custody-publisher"],
    });
    return "emitted";
  } catch (error) {
    logger.warn(`custody deposit publish failed: ${error instanceof Error ? error.message : error} — custody_state=failed`, {
      tags: ["custody-publisher"],
    });
    try {
      await markState("failed");
    } catch (markError) {
      logger.error(`custody_state failed-mark itself failed for ${input.generation_log_uuid}: ${markError instanceof Error ? markError.message : markError}`, {
        tags: ["custody-publisher"],
      });
    }
    return "failed";
  }
}
