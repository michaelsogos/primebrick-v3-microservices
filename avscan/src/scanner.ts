/**
 * scanner — the per-job scan pipeline. Layers re-executed in depth order:
 * cheap deterministic gates first (L2 structural magic), then the L3 clamd
 * deep scan.
 *
 * PURITY CONTRACT (S4 writeback rework, 2026-12-18): the scanner is a pure
 * function of bytes → verdict facts. It owns NO database access of any
 * kind — no writes, no storage-schema reads, no config lookups. Every fact
 * it produces is PUBLISHED to the AVSCAN stream; the storage service owns
 * the writeback inside its governed write path (audit, entity events,
 * tenant authority). The L1 hash-reputation re-check moved storage-side at
 * writeback time (the digest is ingest-time truth in the object_versions
 * row; correctness is identical — an override there convicts even an
 * errored scan — the cost is scanning known-bad bytes, accepted).
 *
 * Attempt semantics (user-ratified): max 2 attempts. A scan-engine error
 * on attempt 1 publishes its attempt-failure fact and throws → redelivery.
 * On the final attempt it publishes the terminal verdict facts (verdict
 * 'error', the FULL original error in evidence) and returns normally —
 * the work IS done, ack is correct.
 */
import { createHash } from "node:crypto";
import { clamdScanBytes } from "./clamd.js";
import { s3GetObject, type S3ClientConfig } from "./seaweed.js";

export class ScanRetryableError extends Error {}

function l2Structural(bytes: Buffer): { pass: boolean; detail: string } {
  if (bytes.length >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a) return { pass: false, detail: "PE/COFF executable magic (MZ)" };
  if (bytes.length >= 4 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46)
    return { pass: false, detail: "ELF executable magic" };
  if (bytes.length >= 4) {
    const b0 = bytes[0]!,
      b1 = bytes[1]!,
      b2 = bytes[2]!,
      b3 = bytes[3]!;
    if (
      (b0 === 0xfe && b1 === 0xed && b2 === 0xfa && (b3 === 0xce || b3 === 0xcf)) ||
      ((b0 === 0xce || b0 === 0xcf) && b1 === 0xfa && b2 === 0xed && b3 === 0xfe)
    )
      return { pass: false, detail: "Mach-O executable magic" };
  }
  if (bytes.length >= 2 && bytes[0] === 0x23 && bytes[1] === 0x21) return { pass: false, detail: "shebang script magic (#!)" };
  return { pass: true, detail: "no dangerous structural signature" };
}

export interface ScanJob {
  object_version_uuid: string;
  sha256: string;
  size_bytes: number;
  physical_bucket: string;
  physical_key: string;
}

export interface ScanEvidenceEvent {
  layer: "l1_hash_reputation" | "l2_structural_validation" | "l3_clamav";
  result: string;
  detail: Record<string, unknown>;
}

/** The verdict facts wire shape — storage's writeback consumer applies them
 *  verbatim inside its governed transaction. The scanner never decides
 *  quarantine case shapes: case_type derives verdict-side (infected →
 *  infected, error → scan_error), retention is storage config. */
export interface ScanVerdictFacts {
  object_version_uuid: string;
  verdict: "clean" | "infected" | "error";
  engine: string;
  signature_version: string | null;
  events: ScanEvidenceEvent[];
}

export interface ScanAttemptFailureFacts {
  object_version_uuid: string;
  attempt: number;
  engine: string;
  error: string;
}

export interface ScannerDeps {
  s3Config: () => Promise<S3ClientConfig>;
  clamdSocket: string;
  clamdVersion: string;
  log: (msg: string, meta?: Record<string, unknown>) => void;
  publishVerdict: (facts: ScanVerdictFacts) => Promise<void>;
  publishAttemptFailure: (facts: ScanAttemptFailureFacts) => Promise<void>;
}

export async function processScanJob(deps: ScannerDeps, job: ScanJob, attempt: number, maxAttempts: number): Promise<void> {
  const isFinalAttempt = attempt >= maxAttempts;
  const engine = deps.clamdVersion;
  const uuid = job.object_version_uuid;

  // --- byte fetch ---------------------------------------------------------
  const s3cfg = await deps.s3Config();
  const bytes = await s3GetObject(s3cfg, job.physical_bucket, job.physical_key);
  if (!bytes) {
    await failAttempt(deps, uuid, attempt, isFinalAttempt, engine, `object bytes missing in store (${job.physical_bucket}/${job.physical_key})`);
    return;
  }

  // --- integrity: the digest in the job is the ingest-time truth ----------
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== job.sha256) {
    // Bytes mutated post-ingest — corruption evidence, not a transient
    // error. Terminal immediately regardless of attempt budget.
    await deps.publishVerdict({
      object_version_uuid: uuid,
      verdict: "error",
      engine,
      signature_version: null,
      events: [
        {
          layer: "l3_clamav",
          result: "error",
          detail: { error: `sha256 mismatch post-ingest: expected ${job.sha256}, got ${digest}`, integrity: true, attempt },
        },
      ],
    });
    deps.log("verdict: error (integrity mismatch)", { object_version_uuid: uuid });
    return;
  }

  // --- L2 structural re-run -----------------------------------------------
  const l2 = l2Structural(bytes);
  if (!l2.pass) {
    await deps.publishVerdict({
      object_version_uuid: uuid,
      verdict: "infected",
      engine,
      signature_version: null,
      events: [{ layer: "l2_structural_validation", result: "infected", detail: { detail: l2.detail, attempt } }],
    });
    deps.log("verdict: infected (L2 structural)", { object_version_uuid: uuid });
    return;
  }

  // --- L3 clamd deep scan ---------------------------------------------------
  let verdict;
  try {
    verdict = await clamdScanBytes(deps.clamdSocket, bytes);
  } catch (err) {
    // Transport failure (socket gone mid-scan, timeout) — same retry
    // semantics as an engine error.
    await failAttempt(deps, uuid, attempt, isFinalAttempt, engine, `clamd transport: ${(err as Error).message}`);
    return;
  }

  if (verdict.status === "error") {
    await failAttempt(deps, uuid, attempt, isFinalAttempt, engine, verdict.detail);
    return;
  }

  if (verdict.status === "infected") {
    await deps.publishVerdict({
      object_version_uuid: uuid,
      verdict: "infected",
      engine,
      signature_version: engine,
      events: [{ layer: "l3_clamav", result: "infected", detail: { signature: verdict.signature, size_bytes: bytes.length, attempt } }],
    });
    deps.log("verdict: infected (L3 clamav)", { object_version_uuid: uuid, signature: verdict.signature });
    return;
  }

  // --- clean ----------------------------------------------------------------
  await deps.publishVerdict({
    object_version_uuid: uuid,
    verdict: "clean",
    engine,
    signature_version: engine,
    events: [{ layer: "l3_clamav", result: "clean", detail: { size_bytes: bytes.length, sha256: digest, attempt } }],
  });
  deps.log("verdict: clean", { object_version_uuid: uuid });
}

/** Publishes the failed-attempt evidence fact, then either the terminal
 *  error verdict facts (final attempt — returns, the consumer acks) or
 *  throws retryable (the consumer naks and the job comes back). */
async function failAttempt(
  deps: ScannerDeps,
  uuid: string,
  attempt: number,
  isFinalAttempt: boolean,
  engine: string,
  errorDetail: string,
): Promise<void> {
  if (!isFinalAttempt) {
    await deps.publishAttemptFailure({ object_version_uuid: uuid, attempt, engine, error: errorDetail });
    deps.log("scan attempt failed — retrying via redelivery", { object_version_uuid: uuid, attempt, error: errorDetail });
    throw new ScanRetryableError(`scan attempt ${attempt} failed: ${errorDetail}`);
  }
  await deps.publishVerdict({
    object_version_uuid: uuid,
    verdict: "error",
    engine,
    signature_version: null,
    events: [{ layer: "l3_clamav", result: "error", detail: { error: errorDetail, attempt } }],
  });
  deps.log("verdict: error (terminal, attempt budget exhausted)", { object_version_uuid: uuid, error: errorDetail });
}
