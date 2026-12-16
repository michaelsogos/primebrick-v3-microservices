/**
 * scanner — the per-job scan pipeline. Layers re-executed in depth order:
 * cheap deterministic gates first (L1 hash reputation — the feed may have
 * learned the hash AFTER ingest; L2 structural magic), then the L3 clamd
 * deep scan. Cheap layers write evidence ONLY on hit (their pass was
 * already proven at ingest); the L3 row is always written — it is the
 * verdict evidence of record.
 *
 * Attempt semantics (user-ratified): max 2 attempts. A scan-engine error
 * on attempt 1 records its evidence row and throws → redelivery. On the
 * final attempt it records evidence + terminal error writeback (scan_state
 * 'error' + scan_error quarantine case carrying the FULL original error)
 * and returns normally — the work IS done, ack is correct.
 */
import { createHash } from "node:crypto";
import { clamdScanBytes } from "./clamd.js";
import { s3GetObject, type S3ClientConfig } from "./seaweed.js";
import type { ScanStore, ScanTarget } from "./store.js";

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
}

export interface ScannerDeps {
  store: ScanStore;
  s3Config: () => Promise<S3ClientConfig>;
  clamdSocket: string;
  clamdVersion: string;
  log: (msg: string, meta?: Record<string, unknown>) => void;
}

export async function processScanJob(deps: ScannerDeps, job: ScanJob, attempt: number, maxAttempts: number): Promise<void> {
  const { store } = deps;
  const target = await store.loadTarget(job.object_version_uuid);
  if (!target) {
    deps.log("scan target missing — nothing to do (object deleted?)", { object_version_uuid: job.object_version_uuid });
    return;
  }
  if (target.scan_state !== "pending") {
    deps.log("scan target already resolved — idempotent ack", {
      object_version_uuid: job.object_version_uuid,
      scan_state: target.scan_state,
    });
    return;
  }

  const isFinalAttempt = attempt >= maxAttempts;
  const engine = deps.clamdVersion;

  // --- byte fetch ---------------------------------------------------------
  const s3cfg = await deps.s3Config();
  const bytes = await s3GetObject(s3cfg, target.physical_bucket, target.physical_key);
  if (!bytes) {
    await failAttempt(deps, target, attempt, isFinalAttempt, engine, null, `object bytes missing in store (${target.physical_bucket}/${target.physical_key})`);
    return;
  }

  // --- integrity: the digest in the job is the ingest-time truth ----------
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== target.sha256) {
    // Bytes mutated post-ingest — this is corruption evidence, not a
    // transient error. Terminal immediately regardless of attempt budget.
    await store.writeVerdict({
      target,
      verdict: "error",
      engine,
      signature_version: null,
      events: [
        {
          layer: "l3_clamav",
          result: "error",
          detail: { error: `sha256 mismatch post-ingest: expected ${target.sha256}, got ${digest}`, integrity: true, attempt },
        },
      ],
      quarantine: {
        case_type: "scan_error",
        reason: `integrity failure: sha256 mismatch post-ingest (expected ${target.sha256}, got ${digest})`,
        retention_days: await store.configInt("quarantine_retention_days", 90),
      },
    });
    return;
  }

  // --- L1 hash reputation re-run ------------------------------------------
  if (await store.threatIntelHit(digest)) {
    await store.writeVerdict({
      target,
      verdict: "infected",
      engine,
      signature_version: null,
      events: [
        { layer: "l1_hash_reputation", result: "infected", detail: { sha256: digest, detail: "sha256 matches threat intelligence feed", attempt } },
      ],
      quarantine: {
        case_type: "infected",
        reason: "sha256 matches threat intelligence feed (post-ingest hit)",
        retention_days: await store.configInt("quarantine_retention_days", 90),
      },
    });
    deps.log("verdict: infected (L1 threat intel)", { object_version_uuid: target.uuid });
    return;
  }

  // --- L2 structural re-run -----------------------------------------------
  const l2 = l2Structural(bytes);
  if (!l2.pass) {
    await store.writeVerdict({
      target,
      verdict: "infected",
      engine,
      signature_version: null,
      events: [{ layer: "l2_structural_validation", result: "infected", detail: { detail: l2.detail, attempt } }],
      quarantine: {
        case_type: "infected",
        reason: `structural validation: ${l2.detail}`,
        retention_days: await store.configInt("quarantine_retention_days", 90),
      },
    });
    deps.log("verdict: infected (L2 structural)", { object_version_uuid: target.uuid });
    return;
  }

  // --- L3 clamd deep scan ---------------------------------------------------
  let verdict;
  try {
    verdict = await clamdScanBytes(deps.clamdSocket, bytes);
  } catch (err) {
    // Transport failure (socket gone mid-scan, timeout) — same retry
    // semantics as an engine error.
    await failAttempt(deps, target, attempt, isFinalAttempt, engine, null, `clamd transport: ${(err as Error).message}`);
    return;
  }

  if (verdict.status === "error") {
    await failAttempt(deps, target, attempt, isFinalAttempt, engine, null, verdict.detail);
    return;
  }

  if (verdict.status === "infected") {
    await store.writeVerdict({
      target,
      verdict: "infected",
      engine,
      signature_version: engine,
      events: [{ layer: "l3_clamav", result: "infected", detail: { signature: verdict.signature, size_bytes: bytes.length, attempt } }],
      quarantine: {
        case_type: "infected",
        reason: `clamav detection: ${verdict.signature}`,
        retention_days: await store.configInt("quarantine_retention_days", 90),
      },
    });
    deps.log("verdict: infected (L3 clamav)", { object_version_uuid: target.uuid, signature: verdict.signature });
    return;
  }

  // --- clean ----------------------------------------------------------------
  await store.writeVerdict({
    target,
    verdict: "clean",
    engine,
    signature_version: engine,
    events: [{ layer: "l3_clamav", result: "clean", detail: { size_bytes: bytes.length, sha256: digest, attempt } }],
  });
  deps.log("verdict: clean", { object_version_uuid: target.uuid });
}

/** Records the failed-attempt evidence, then either the terminal error
 *  writeback (final attempt — returns, the consumer acks) or throws
 *  retryable (the consumer naks and the job comes back). */
async function failAttempt(
  deps: ScannerDeps,
  target: ScanTarget,
  attempt: number,
  isFinalAttempt: boolean,
  engine: string,
  signatureVersion: string | null,
  errorDetail: string,
): Promise<void> {
  if (!isFinalAttempt) {
    await deps.store.insertScanEvent({
      object_version_uuid: target.uuid,
      layer: "l3_clamav",
      result: "error",
      engine,
      signature_version: signatureVersion,
      detail: { error: errorDetail, attempt },
    });
    deps.log("scan attempt failed — retrying via redelivery", { object_version_uuid: target.uuid, attempt, error: errorDetail });
    throw new ScanRetryableError(`scan attempt ${attempt} failed: ${errorDetail}`);
  }
  await deps.store.writeVerdict({
    target,
    verdict: "error",
    engine,
    signature_version: signatureVersion,
    events: [{ layer: "l3_clamav", result: "error", detail: { error: errorDetail, attempt } }],
    quarantine: {
      case_type: "scan_error",
      reason: errorDetail,
      retention_days: await deps.store.configInt("quarantine_retention_days", 90),
    },
  });
  deps.log("scan attempts exhausted — terminal error verdict + scan_error quarantine case", {
    object_version_uuid: target.uuid,
    attempt,
    error: errorDetail,
  });
}
