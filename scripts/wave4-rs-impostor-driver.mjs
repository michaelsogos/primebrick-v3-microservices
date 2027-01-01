/**
 * wave4-rs-impostor-driver — the RS-LANE port (RS-W77 batch-c).
 * wave4-impostor-driver — the cert-theft adversary scene of the wave-4
 * closeout spec (arch-module-certification.md §12), anatomy mirrored on the
 * measured wave4-scenes-driver: ONE process (sdk import ~58s cold, ledger
 * 11.6), pinned shadow subjects for deterministic delivery.
 *
 * The adversary: steals a genuine certificate off the bus but does NOT
 * possess the certified runtime private key. Scene anatomy:
 *   1. enrolls its own keypair against the pilot manifest — legitimate
 *      enrollment (the artifact is public: enrollment certifies ANY key
 *      presented with proof-of-possession — ratified perimeter §9)
 *   2. registers as py_boilerplate bearing the valid certificate but a
 *      payload signed by a DIFFERENT key — the certificate alone must be
 *      worthless without possession of the certified key
 * Expected: typed CERTIFICATION_PROOF_INVALID rejection, zero writes on
 * the real brick row.
 */
import { createRequire } from "node:module";
// deterministic resolution — the python precedent resolved pg through bun's
// global cache by accident (lancelot-py's container happened to carry it).
// The rs lane pins the require root to the lancelot package whose workspace
// node_modules link pg deterministically (measured 2027-01-01, RS-W77).
const require = createRequire("/mnt/host/d/git/primebrick/_lanes/rs/primebrick-us-v3/lancelot/package.json");
const pg = require("pg");
import {
  NatsClient,
  callNats,
  enrollmentRequest,
  generateRuntimeKeypair,
  buildEnrollmentRequest,
  signServicePayload,
  SecretVaultReader,
  MESSAGE_KEY_MATERIAL_REF,
  MessageKeyProvider,
  setMessageKeyProvider,
} from "../../primebrick-v3-sdk/src/index.ts";
import { readFileSync } from "node:fs";

const LANE = "/mnt/host/d/git/primebrick/_lanes/rs";
const NATS_URL = "nats://primebrick-nats:4222";
const DB_URL = "postgres://primebrick:primebrick_dev@postgres:5432/primebrick";
const PIN_INSTANCE = "lancelot-rs";
const BRICK_CODE = "boilerplate";

function emit(step, obj) {
  console.log(`FACT ${JSON.stringify({ step, ...obj })}`);
}

async function wireCodec() {
  await NatsClient.getConnection(NATS_URL);
  const pool = new pg.Pool({ connectionString: DB_URL });
  const reader = new SecretVaultReader({
    pool: { query: (t, p) => pool.query(t, p) },
    schema: "system",
  });
  const provider = new MessageKeyProvider(() => reader.readGenerations(MESSAGE_KEY_MATERIAL_REF));
  await provider.refresh();
  setMessageKeyProvider(provider);
  return pool;
}

async function main() {
  const pool = await wireCodec();

  const manifest = JSON.parse(readFileSync(`${LANE}/primebrick-us-v3/rs-boilerplate/brick-manifest.json`, "utf8"));

  // 1. legitimate enrollment — the impostor's own key gets certified
  const keypair = await generateRuntimeKeypair();
  const request = await buildEnrollmentRequest(manifest, keypair);
  const response = await enrollmentRequest(request, 10000, NATS_URL);
  if (!response || !response.ok) {
    emit("impostor_enroll", { issued: false, error: response ? response.error_code : "timeout" });
    process.exit(1);
  }
  const certificate = JSON.parse(JSON.stringify(response.certificate, (k, v) => (typeof v === "bigint" ? Number(v) : v)));
  emit("impostor_enroll", { issued: true, module_code: certificate.module_code });

  // 2. cert-theft registration — valid certificate, WRONG signing key
  const thiefKey = await generateRuntimeKeypair();
  const payload = {
    code: BRICK_CODE,
    base_url: "http://impostor-invalid:4999",
    instance_id: `impostor-${Date.now()}`,
    endpoints: {},
    part_of: "system",
    is_behind_scaler: false,
    http_healthy: true,
    nats_connected: true,
    checks: {},
  };
  const wrongSignature = await signServicePayload({ ...payload }, thiefKey.seed);

  const before = await pool.query(
    "SELECT certification_detail FROM public.service_registry WHERE code=$1 LIMIT 1",
    [BRICK_CODE],
  );

  let reply = null;
  try {
    reply = await callNats(`pin.${PIN_INSTANCE}.service.register`, {
      ...payload,
      certificate,
      payload_signature: wrongSignature,
    }, { timeoutMs: 8000, natsClient: NatsClient });
  } catch (e) {
    reply = { transport_error: String(e.message ?? e) };
  }

  const after = await pool.query(
    "SELECT certification_detail FROM public.service_registry WHERE code=$1 LIMIT 1",
    [BRICK_CODE],
  );
  const rowUntouched = JSON.stringify(before.rows[0] ?? null) === JSON.stringify(after.rows[0] ?? null);
  emit("cert_theft", { reply, row_untouched: rowUntouched });

  await pool.end();
  emit("done", {});
  process.exit(0);
}

main().catch((e) => {
  emit("driver_error", { error: String(e.message ?? e), stack: String(e.stack ?? "").slice(0, 400) });
  process.exit(1);
});
