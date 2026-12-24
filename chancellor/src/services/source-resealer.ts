/**
 * source-resealer — TOC-5b periodic maintenance that keeps the arm-time-
 * frozen payload sources inside the retained key window (D2 = (ii)
 * cryptographic copy, ratified 2026-12-09).
 *
 * Why this exists: key generations rotate (7-day cap) and retired keys are
 * DESTROYED — that destruction is what makes rotation real. But a source
 * message is frozen at arm time and can live for months, so without
 * maintenance every long-lived schedule would simultaneously hit the
 * generation wall one week after the last re-arm. The resealer re-wraps
 * each source under the current generation BEFORE its key disappears —
 * the KMS ReEncrypt shape: byte-identical plaintext, fresh envelope only.
 *
 * Fork B invisibility: the pass rewrites ONLY the rollup'd source message
 * on `jobs.payload.chancellor.<uuid>` — it never touches a schedule declaration,
 * so no schedule timing or @every anchor ever moves because of
 * maintenance. Legacy embedded declarations carry no source and convert
 * at the next re-arm; until then they are exactly as exposed as they were
 * before this machinery existed, never worse.
 *
 * Read path: ONE ephemeral consumer batch over `jobs.payload.chancellor.>` —
 * rollup compaction means the stream physically holds exactly the latest
 * message per subject, so a single `deliver all` fetch IS the census.
 */
import {
  NatsClient,
  getMessageKeyProvider,
  rewrapEnvelope,
  isEnvelope,
  peekEnvelopeGeneration,
  logger,
  extJsonParse,
} from "@primebrick/sdk";
import type { MessageKeyProvider } from "@primebrick/sdk";
import { buildMsgHeaders } from "@primebrick/sdk";

export interface ResealReport {
  resealed: string[];
  already_current: string[];
  errors: { subject: string; error: string }[];
}

export async function resealPayloadSources(opts?: {
  keyProvider?: MessageKeyProvider;
  stream?: string;
}): Promise<ResealReport> {
  const stream = opts?.stream ?? "JOBS";
  const provider = opts?.keyProvider ?? getMessageKeyProvider();
  const report: ResealReport = { resealed: [], already_current: [], errors: [] };
  const current = provider?.currentKey() ?? null;
  if (!provider || !current) {
    report.errors.push({ subject: "jobs.payload.>", error: "key provider not ready — pass skipped" });
    return report;
  }
  const js = NatsClient.getJetStream();
  let batch: AsyncIterable<{ subject: string; data: Uint8Array; headers?: { get(k: string): string; keys(): Iterable<string> } }>;
  try {
    const cons = await js.consumers.get(stream, {
      filter_subjects: ["jobs.payload.chancellor.>"],
      deliver_policy: "all",
      ack_policy: "none",
    } as never);
    batch = await cons.fetch({ max_messages: 512, expires: 5000 });
  } catch (error) {
    report.errors.push({ subject: "jobs.payload.>", error: `source census failed: ${String(error)}` });
    return report;
  }
  for await (const msg of batch) {
    const subject = msg.subject;
    try {
      const gen = peekEnvelopeGeneration(msg.data);
      if (gen === null) {
        report.errors.push({ subject, error: "not a sealed envelope — plaintext or foreign bytes on a source subject" });
        continue;
      }
      if (gen === current.generation) {
        report.already_current.push(subject);
        continue;
      }
      const envelope = extJsonParse(new TextDecoder().decode(msg.data)) as Parameters<typeof rewrapEnvelope>[0];
      if (!isEnvelope(envelope)) {
        report.errors.push({ subject, error: "generation peeked but frame is not an envelope" });
        continue;
      }
      const wire = await rewrapEnvelope(envelope, (g) => provider.keyForGeneration(g), current.key, current.generation);
      // Transport headers travel verbatim — they carry no secrets (the
      // sensitive ones are sealed inside); rollup re-stamped because the
      // republish IS the compaction directive for the new generation.
      // buildMsgHeaders is MANDATORY: the nats.js v3 client calls
      // hdrs.encode() at publish time and rejects plain objects — a
      // compile-time cast hid exactly that until the live proof caught it.
      const record: Record<string, string> = {};
      if (msg.headers) for (const k of msg.headers.keys()) record[k] = msg.headers.get(k);
      record["Nats-Rollup"] = "sub";
      await js.publish(subject, new TextEncoder().encode(wire), { headers: buildMsgHeaders(record) });
      report.resealed.push(subject);
    } catch (error) {
      // Never leak payload material into the report — the error string is
      // the exception message only, never the ciphertext or plaintext.
      const message = String(error instanceof Error ? error.message : error);
      report.errors.push({ subject, error: message });
      logger.warn(`source reseal: ${subject} failed (${message})`, { tags: ["jobs"] });
    }
  }
  logger.done(
    `source reseal: ${report.resealed.length} resealed, ${report.already_current.length} already-current, ${report.errors.length} errors`,
    { tags: ["jobs"] },
  );
  return report;
}
