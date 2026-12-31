/**
 * certification-verifier — wave-4 consumption slice (arch-module-certification
 * §11.5): lancelot verifies the brick-runtime certificate + payload proof
 * presented at service.register / service.heartbeat, OFFLINE mathematically.
 *
 * Two legs, both mandatory (a valid signature under a forged certificate is
 * worthless):
 *   1. the certificate verifies against the KMS certification public key,
 *      derived in-memory from the mesh root of the certificate's own
 *      generation — never stored, never a galahad roundtrip;
 *   2. the payload signature verifies against the runtime public key bound
 *      in the certificate, over the canonical form of the payload with
 *      exactly `certificate`+`payload_signature` stripped.
 *
 * Verdict algebra (ratified):
 *   certified    — both legs pass; the row is flagged with evidence detail
 *   invalid      — proof present but mathematically wrong or malformed: an
 *                  active attack surface, NEVER a transition case → the
 *                  registration is rejected typed, the heartbeat is dropped
 *   absent       — no proof fields at all: honest observe-mode (the fleet
 *                  carries no signed artifacts yet) → registered uncertified
 *   unverifiable — the mesh generation is unknown locally: substrate gap,
 *                  never proof of attack → observe-mode, zero-instance doctrine
 *
 * Mesh wiring is avalon-identical (the one compliant precedent): Redis root
 * store + syncMeshFromInfra with the sanctioned metadata-only PG probes.
 * Lancelot wires NO rotation sweep — it owns no FLE tables.
 */
import {
  RedisMeshRootStore,
  syncMeshFromInfra,
  anchorExistsPg,
  maxAnchorGenerationPg,
  deriveBrickCertSeed,
  ed25519PublicFromSeed,
  verifyCertificateOffline,
  verifyServicePayloadProof,
  getRedisClient,
  logger,
  type BrickRuntimeCertificate,
} from "@primebrick/sdk";
// standards-exempt: getPool — infra custody seam mirroring the avalon
// anchorExistsPg sanctioned pattern: metadata-only probes of
// galahad.root_anchor, never domain SQL.
import { getPool } from "../../db/dal-gateway.js";

let meshStore: RedisMeshRootStore | null = null;

/** generation → derived KMS certification public key. The derivation is
 *  deterministic pure math over immutable root material, so a cached entry
 *  can never go stale; a generation's key is correct forever or never. */
const certPubkeyCache = new Map<number, Uint8Array>();

/**
 * Boot-time mesh sync — idempotent, fail-soft: when the mesh cannot sync
 * (redis down, rendezvous empty at cold zero-instance boot) the verifier
 * degrades to `unverifiable` observe-mode verdicts, never boot-blocking.
 * Also invoked read-through when a certificate cites a generation the
 * local store does not know — mesh rotation self-heal.
 */
export async function syncCertificationMesh(): Promise<void> {
  if (meshStore === null) meshStore = new RedisMeshRootStore();
  const redis = getRedisClient();
  if (redis === null) {
    logger.warn("certification mesh sync skipped — redis client unavailable", { tags: ["nats", "certification"] });
    return;
  }
  try {
    const outcome = await syncMeshFromInfra(meshStore, {
      redisGet: async (key) => redis.get(key),
      redisSetNx: async (key, value) => (await redis.set(key, value, { NX: true })) !== null,
      maxAnchorGeneration: () =>
        maxAnchorGenerationPg(async (sql, params) => {
          const r = await getPool().query(sql, params);
          return { rows: r.rows as unknown[] };
        }),
      anchorExists: () =>
        anchorExistsPg(async (sql, params) => {
          const r = await getPool().query(sql, params);
          return { rows: r.rows as unknown[] };
        }),
    });
    logger.info("certification mesh sync resolved", { tags: ["nats", "certification"], ...outcome });
  } catch (err) {
    logger.warn("certification mesh sync failed — verification degrades to unverifiable observe-mode until a sync succeeds", {
      tags: ["nats", "certification"],
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export type ProofVerdict =
  | { kind: "certified"; detail: Record<string, unknown> }
  | { kind: "invalid"; reason: string }
  | { kind: "absent" }
  | { kind: "unverifiable"; reason: string };

/** The certificate travels as Record<string,unknown> on the wire with
 *  ext-json number/bigint duality — coerce the numeric fields to Number
 *  (the verification math is number/bigint invariant by contract, but the
 *  typed interface wants numbers). Shape-missing fields make the proof
 *  malformed → invalid, never an exception. */
function coerceCertificate(raw: Record<string, unknown>): BrickRuntimeCertificate | null {
  if (raw.cert_type !== "brick-runtime-v1") return null;
  if (typeof raw.module_code !== "string" || typeof raw.artifact_hash !== "string") return null;
  if (typeof raw.runtime_public_key !== "string" || typeof raw.key_fingerprint !== "string") return null;
  if (typeof raw.issued_at !== "string" || typeof raw.signature !== "string") return null;
  const version = Number(raw.version);
  const mesh_generation = Number(raw.mesh_generation);
  if (!Number.isFinite(version) || !Number.isFinite(mesh_generation)) return null;
  return {
    version: version as 1,
    cert_type: "brick-runtime-v1",
    module_code: raw.module_code,
    artifact_hash: raw.artifact_hash,
    runtime_public_key: raw.runtime_public_key,
    key_fingerprint: raw.key_fingerprint,
    mesh_generation,
    issued_at: raw.issued_at,
    signature: raw.signature,
  };
}

/**
 * Verify the presented proof of a service.register / service.heartbeat
 * payload. NEVER throws: a malformed or hostile payload is a verdict, not
 * an exception — the gate decides what the verdict means.
 */
export async function verifyPresentedProof(payload: Record<string, unknown>): Promise<ProofVerdict> {
  const hasCert = payload.certificate !== undefined && payload.certificate !== null;
  const hasSig = typeof payload.payload_signature === "string" && payload.payload_signature.length > 0;
  if (!hasCert && !hasSig) return { kind: "absent" };
  if (hasCert !== hasSig) {
    return { kind: "invalid", reason: "half proof — certificate and payload_signature must travel together or both be absent" };
  }

  // strip exactly the two proof fields — the signer signed the payload
  // BEFORE adding them, byte-for-byte (sdk attachProof contract).
  const { certificate: certRaw, payload_signature: payloadSignature, ...signedPayload } = payload;

  const cert = coerceCertificate(certRaw as Record<string, unknown>);
  if (cert === null) {
    return { kind: "invalid", reason: "certificate malformed — missing or mistyped required fields" };
  }

  // leg 1 substrate: the mesh root of the certificate's own generation.
  // Read-through sync on miss — mesh rotation must never strand verifiers.
  let root = meshStore?.rootFor(cert.mesh_generation) ?? null;
  if (root === null) {
    await syncCertificationMesh();
    root = meshStore?.rootFor(cert.mesh_generation) ?? null;
  }
  if (root === null) {
    return { kind: "unverifiable", reason: `mesh generation ${cert.mesh_generation} unknown locally — substrate gap, never proof of attack` };
  }

  let pubkey = certPubkeyCache.get(cert.mesh_generation) ?? null;
  if (pubkey === null) {
    const certSeed = await deriveBrickCertSeed(new Uint8Array(root));
    pubkey = await ed25519PublicFromSeed(certSeed);
    certPubkeyCache.set(cert.mesh_generation, pubkey);
  }

  const certOk = await verifyCertificateOffline(cert, pubkey);
  if (!certOk) {
    return { kind: "invalid", reason: "certificate signature does not verify against the mesh-derived KMS certification key — forged certificate" };
  }

  const sigOk = await verifyServicePayloadProof(signedPayload, payloadSignature as string, cert);
  if (!sigOk) {
    return { kind: "invalid", reason: "payload signature does not verify against the certified runtime key" };
  }

  return {
    kind: "certified",
    detail: {
      module_code: cert.module_code,
      key_fingerprint: cert.key_fingerprint,
      mesh_generation: cert.mesh_generation,
      verified_at: new Date().toISOString(),
    },
  };
}
