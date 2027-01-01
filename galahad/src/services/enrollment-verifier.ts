/**
 * enrollment-verifier — the 4-gate enrollment pipeline (wave-3,
 * arch-module-certification.md §9.5). Fail-closed by construction: a single
 * NO at any gate rejects the brick with a typed error that says exactly
 * why, and EVERY attempt — issued or rejected — lands in the audit table.
 *
 * The gates, in order:
 *   a. the manifest signature verifies against the embedded author key
 *      (universal offline math — tampered manifests die here);
 *   b. the artifact_hash claimed by the brick matches the recomputed hash
 *      of the presented manifest (the brick cannot lie about its identity);
 *   c. the author fingerprint is in trusted_author_keys with status active;
 *   d. the module is in installed_bricks AND the artifact hash matches the
 *      install-time pin.
 * Registry rows failing signature verification are inexistent by
 * construction — and their presence surfaces in the audit detail as
 * registry corruption evidence.
 *
 * WAVE-3 IS NOT A BOOT GATE: enrollment is built and measured end-to-end
 * but nothing in the brick boot path depends on it yet. The gates arrive
 * in wave 4 (challenge-response in the SDKs) and wave 5 (bus keys only to
 * certified bricks). Never big-bang.
 */

import { createHash } from "node:crypto";
import {
  logger,
  artifactHashOfManifest,
  verifyManifestSignature,
  verifyEnrollmentPop,
  authorFingerprintOfManifest,
  signCertificate,
  enrollmentSubscribe,
  type EnrollmentRequest,
  type EnrollmentResponse,
  type BrickRuntimeCertificate,
} from "@primebrick/sdk";
import { getDal } from "../db/dal.js";
import { deriveCertificationKeys } from "./cert-issuance.js";
import { makeRuntimeTrustRegistry } from "./trust-registry.js";

// standards-exempt: getPool — the enrollment audit is physical infra
// (never an entity), raw parameterized SQL is the sanctioned seam.
async function audit(entry: {
  module_code: string | null;
  artifact_hash: string | null;
  runtime_key_fingerprint: string | null;
  author_fingerprint: string | null;
  outcome: "issued" | "rejected";
  rejection_code: string | null;
  detail: string | null;
}): Promise<void> {
  try {
    const pool = getDal().getPool();
    await pool.query(
      `INSERT INTO galahad.brick_enrollments (module_code, artifact_hash, runtime_key_fingerprint, author_fingerprint, outcome, rejection_code, detail)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        entry.module_code,
        entry.artifact_hash,
        entry.runtime_key_fingerprint,
        entry.author_fingerprint,
        entry.outcome,
        entry.rejection_code,
        entry.detail,
      ],
    );
  } catch (e) {
    // audit failure never changes the enrollment verdict — but it is loud:
    // an audit that cannot write is itself a security-relevant fact.
    logger.error("enrollment audit write failed", {
      tags: ["kms", "certification", "security"],
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

function runtimeKeyFingerprint(spkiBase64: string): string | null {
  try {
    const spki = new Uint8Array(Buffer.from(spkiBase64, "base64"));
    if (spki.length !== 44) return null;
    // sha256 hex of the raw key — same construction as the author fingerprint
    const raw = spki.subarray(spki.length - 32);
    return createHash("sha256").update(raw).digest("hex");
  } catch {
    return null;
  }
}

export async function verifyEnrollment(req: EnrollmentRequest | null): Promise<EnrollmentResponse> {
  // gate 0 — shape: malformed requests die before any crypto.
  // version arrives as bigint across the ext-json wire (every integer
  // revives as bigint by contract) — Number() coercion is type-agnostic.
  if (
    req === null ||
    Number(req.version) !== 1 ||
    typeof req.module_code !== "string" ||
    typeof req.artifact_hash !== "string" ||
    typeof req.runtime_public_key !== "string" ||
    typeof req.manifest !== "object" ||
    req.manifest === null
  ) {
    await audit({
      module_code: null,
      artifact_hash: null,
      runtime_key_fingerprint: null,
      author_fingerprint: null,
      outcome: "rejected",
      rejection_code: "enroll_malformed_request",
      detail: "request missing or malformed — not a valid enrollment v1 shape",
    });
    return { ok: false, error_code: "enroll_malformed_request" };
  }

  const authorFp = await authorFingerprintOfManifest(req.manifest);
  const runtimeFp = runtimeKeyFingerprint(req.runtime_public_key);
  const auditBase = {
    module_code: req.module_code,
    artifact_hash: req.artifact_hash,
    runtime_key_fingerprint: runtimeFp,
    author_fingerprint: authorFp,
  };

  // gate pop — proof-of-possession (wave-4, CSR semantics): the request must
  // be signed by the very runtime key it certifies. FIRST crypto gate: cheap,
  // key-only, no registry involved — garbage and replayed-no-key traffic dies
  // here before any manifest math. An absent or malformed pop IS a failed
  // proof, never a shape error: the requester failed to demonstrate possession.
  const popOk = await verifyEnrollmentPop(req);
  if (!popOk) {
    await audit({
      ...auditBase,
      outcome: "rejected",
      rejection_code: "enroll_bad_pop",
      detail: "proof-of-possession missing or does not verify — the requester does not hold the runtime private key it certifies",
    });
    return { ok: false, error_code: "enroll_bad_pop" };
  }

  // gate a — the manifest signature verifies against the embedded author key
  const sigOk = await verifyManifestSignature(req.manifest);
  if (!sigOk) {
    await audit({
      ...auditBase,
      outcome: "rejected",
      rejection_code: "enroll_bad_manifest",
      detail: "manifest signature does not verify against the embedded author key — tampered or stripped manifest",
    });
    return { ok: false, error_code: "enroll_bad_manifest" };
  }

  // gate b — the claimed artifact hash matches the presented manifest
  const recomputed = artifactHashOfManifest(req.manifest);
  if (recomputed !== req.artifact_hash) {
    await audit({
      ...auditBase,
      outcome: "rejected",
      rejection_code: "enroll_bad_manifest",
      detail: `artifact_hash mismatch: claimed ${req.artifact_hash.slice(0, 16)}… recomputed ${recomputed.slice(0, 16)}… — the brick lies about its own identity`,
    });
    return { ok: false, error_code: "enroll_bad_manifest" };
  }

  // gates c+d — the registries, verified rows only
  const registry = await makeRuntimeTrustRegistry();
  const [authors, bricks] = await Promise.all([registry.readTrustedAuthors(), registry.readInstalledBricks()]);
  const corruptCount = authors.corruptCount + bricks.corruptCount;
  const corruptNote = corruptCount > 0 ? ` registry_corrupt:${corruptCount} row(s) failed signature verification and were treated as inexistent` : "";

  // gate c — author trusted and active
  const authorRow = authors.valid.find((r) => r.fingerprint === authorFp && r.status === "active");
  if (!authorRow) {
    await audit({
      ...auditBase,
      outcome: "rejected",
      rejection_code: "enroll_untrusted_author",
      detail: `author fingerprint ${authorFp ?? "unparseable"} is not in the active trusted registry of this installation${corruptNote}`,
    });
    return { ok: false, error_code: "enroll_untrusted_author", detail: corruptNote || undefined };
  }

  // gate d — brick installed, artifact hash matching the install-time pin
  const brickRow = bricks.valid.find((r) => r.module_code === req.module_code);
  if (!brickRow) {
    await audit({
      ...auditBase,
      outcome: "rejected",
      rejection_code: "enroll_not_installed",
      detail: `module ${req.module_code} was never installed in this installation — a genuine artifact is not secret, installation is the operator's act${corruptNote}`,
    });
    return { ok: false, error_code: "enroll_not_installed", detail: corruptNote || undefined };
  }
  if (brickRow.artifact_hash !== req.artifact_hash) {
    await audit({
      ...auditBase,
      outcome: "rejected",
      rejection_code: "enroll_artifact_mismatch",
      detail: `artifact hash differs from the install-time pin — this is not the artifact the operator accepted${corruptNote}`,
    });
    return { ok: false, error_code: "enroll_artifact_mismatch", detail: corruptNote || undefined };
  }

  // all gates green — issue the certificate
  const keys = await deriveCertificationKeys();
  const unsigned: Omit<BrickRuntimeCertificate, "signature"> = {
    version: 1,
    cert_type: "brick-runtime-v1",
    module_code: req.module_code,
    artifact_hash: req.artifact_hash,
    runtime_public_key: req.runtime_public_key,
    key_fingerprint: runtimeFp ?? "",
    mesh_generation: keys.meshGeneration,
    issued_at: new Date().toISOString(),
  };
  const certificate = await signCertificate(unsigned, keys.certSeed);
  await audit({
    ...auditBase,
    outcome: "issued",
    rejection_code: null,
    detail: `certificate issued — mesh generation ${keys.meshGeneration}, author '${authorRow.author_label}'${corruptNote}`,
  });
  logger.done(`enrollment issued: ${req.module_code} (runtime key ${(runtimeFp ?? "?").slice(0, 16)}…)`, {
    tags: ["kms", "certification"],
  });
  return { ok: true, certificate };
}

/** Boot wiring — runs after bootKmsRuntime in onReady: the mesh exists, so
 *  certification keys can be derived at use time. */
export async function bootEnrollmentChannel(): Promise<void> {
  await enrollmentSubscribe(verifyEnrollment);
}
