/**
 * wave3-enroll-driver — the brick-side protocol actor of the wave-3 spec.
 * Plays EXACTLY what a brick does at boot (anatomy Q1=B ratified): generate
 * the runtime keypair in-process, read the signed manifest, publish the
 * enrollment request on the plaintext service.enroll subject, await the
 * KMS answer. The private key never leaves this process.
 *
 * Commands:
 *   probe                     — deliberately malformed request: expects a
 *                               TYPED rejection (proves the subscriber is alive)
 *   enroll <tree>             — genuine enrollment for the fixture tree
 *   enroll-tampered <tree>    — enroll with a 1-byte-tampered manifest
 *
 * On success (`enroll`) the driver ALSO verifies the certificate offline
 * against the KMS certification key it derives itself from the mesh root —
 * the omniscient-verifier pattern: mathematically, no KMS roundtrip needed.
 */
import { readFileSync } from "node:fs";
import {
  enrollmentRequest,
  generateRuntimeKeypair,
  buildEnrollmentRequest,
  verifyCertificateOffline,
  deriveBrickCertSeed,
  ed25519PublicFromSeed,
  createRedisClient,
  decodeMeshWindow,
} from "../../primebrick-v3-sdk/src/index.ts";

const LANE = "/mnt/host/d/git/primebrick/_lanes/py";
const SCRATCH = `${LANE}/.scratch-wave3`;
const NATS_URL = "nats://primebrick-nats:4222";
const REDIS_URL = "redis://redis:6379";

async function kmsCertPublicKey() {
  const redis = await createRedisClient(REDIS_URL);
  const raw = await redis.get("kms:mesh:root");
  if (!raw) throw new Error("mesh rendezvous empty");
  const window = decodeMeshWindow(raw);
  let current = 0;
  for (const gen of window.keys()) if (gen > current) current = gen;
  const rootMaterial = window.get(current);
  const certSeed = await deriveBrickCertSeed(new Uint8Array(rootMaterial));
  return ed25519PublicFromSeed(certSeed);
}

async function doEnroll(manifest, label) {
  // anatomy Q1=B — the keypair is born here and never leaves the process
  const keypair = await generateRuntimeKeypair();
  // the ONE construction path — pop signed by construction (wave-4)
  const request = await buildEnrollmentRequest(manifest, keypair);
  const response = await enrollmentRequest(request, 10000, NATS_URL);
  if (response === null) {
    console.log("NO_ANSWER — timeout: the enrollment channel did not respond");
    process.exit(1);
  }
  if (!response.ok) {
    console.log(`REJECTED ${response.error_code}`);
    process.exit(0);
  }
  console.log("ENROLL_ISSUED");
  // offline mathematical verification — no KMS roundtrip, pure ed25519
  const kmsPub = await kmsCertPublicKey();
  const valid = await verifyCertificateOffline(response.certificate, kmsPub);
  if (!valid) {
    console.log("CERT_OFFLINE_VERIFICATION_FAILED — the certificate signature does not verify against the mesh-derived KMS key");
    process.exit(1);
  }
  // binding checks — the certificate must bind THIS module, THIS artifact, THIS key
  const cert = response.certificate;
  const bindingsOk =
    cert.module_code === manifest.brick.code &&
    cert.artifact_hash === request.artifact_hash &&
    cert.runtime_public_key === keypair.publicKeySpkiBase64 &&
    cert.cert_type === "brick-runtime-v1";
  if (!bindingsOk) {
    console.log("CERT_BINDING_FAILED — certificate fields do not bind the requesting identity");
    process.exit(1);
  }
  console.log("CERT_OFFLINE_VERIFIED");
  process.exit(0);
}

async function main() {
  const [cmd, tree] = process.argv.slice(2);
  // the fixture is read lazily — the malformed probe must work even before
  // the fixture world exists (it is the preflight readiness signal)
  const fx = cmd === "probe" ? null : JSON.parse(readFileSync(`${SCRATCH}/fixture.json`, "utf8"));

  switch (cmd) {
    case "probe": {
      // malformed on purpose — a typed rejection (never a timeout) proves life
      const response = await enrollmentRequest({ garbage: true }, 8000, NATS_URL);
      if (response === null) {
        console.log("NO_ANSWER");
        process.exit(1);
      }
      if (!response.ok && response.error_code === "enroll_malformed_request") {
        console.log("TYPED_REJECTION enroll_malformed_request");
        process.exit(0);
      }
      console.log(`UNEXPECTED ${JSON.stringify(response)}`);
      process.exit(1);
    }
    case "enroll": {
      const dir = fx.trees[tree];
      if (!dir) throw new Error(`unknown fixture tree '${tree}'`);
      const manifest = JSON.parse(readFileSync(`${dir}/brick-manifest.json`, "utf8"));
      return doEnroll(manifest, tree);
    }
    case "enroll-tampered": {
      const dir = fx.trees[tree];
      if (!dir) throw new Error(`unknown fixture tree '${tree}'`);
      const manifest = JSON.parse(readFileSync(`${dir}/brick-manifest.json`, "utf8"));
      // one byte of tampering: flip the first hex digit of the first file hash
      const firstFile = Object.keys(manifest.files).sort()[0];
      const h = manifest.files[firstFile];
      manifest.files[firstFile] = (h[0] === "0" ? "1" : "0") + h.slice(1);
      return doEnroll(manifest, tree);
    }
    case "enroll-badpop": {
      const dir = fx.trees[tree];
      if (!dir) throw new Error(`unknown fixture tree '${tree}'`);
      const manifest = JSON.parse(readFileSync(`${dir}/brick-manifest.json`, "utf8"));
      const keypair = await generateRuntimeKeypair();
      const request = await buildEnrollmentRequest(manifest, keypair);
      // corrupt the proof-of-possession: flip the first base64 char —
      // everything else is genuine, only the possession proof is broken
      const pop = request.pop_signature;
      request.pop_signature = (pop[0] === "A" ? "B" : "A") + pop.slice(1);
      const response = await enrollmentRequest(request, 10000, NATS_URL);
      if (response === null) {
        console.log("NO_ANSWER");
        process.exit(1);
      }
      if (!response.ok) {
        console.log(`REJECTED ${response.error_code}`);
        process.exit(0);
      }
      console.log("UNEXPECTEDLY_ISSUED — a broken proof-of-possession must never be certified");
      process.exit(1);
    }
    default:
      throw new Error(`unknown command '${cmd}'`);
  }
}

main().catch((e) => {
  console.error("driver failure:", e.message ?? e);
  process.exit(1);
});
