/**
 * wave4-scenes-driver — the wave-4 verification actor as ONE process.
 *
 * Measured root cause of the multi-process architecture's failure (ledger
 * 11.6): importing the sdk src graph costs ~58s per process inside the lane
 * container (cold bun transpile over the mounted Windows host fs), so a
 * process-per-scene design pays it 8+ times, hits timeouts, and the zombie
 * fallout poisons the measurement. This driver pays the import ONCE and
 * performs enrollment + every register/heartbeat scene + the DB probes
 * in-process, emitting one JSON fact per line (prefix FACT) for the host
 * orchestrator to judge. The private runtime key never leaves the process —
 * exactly like a real brick.
 *
 * Traffic targets the PINNED shadow subjects of the lane lancelot instance
 * (pin.<instance>.<subject>) — deterministic deliverability, the shared
 * fleet never participates.
 */
import pg from "pg";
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

const LANE = "/mnt/host/d/git/primebrick/_lanes/py";
const NATS_URL = "nats://primebrick-nats:4222";
const DB_URL = "postgres://primebrick:primebrick_dev@postgres:5432/primebrick";
const PIN_INSTANCE = "lancelot-py";
const PROBE_CODE = "wave4probe";
const PROBE_BASE_URL = "http://wave4probe-invalid:3999";

function emit(step, obj) {
  console.log(`FACT ${JSON.stringify({ step, ...obj })}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadManifest(tree) {
  return JSON.parse(readFileSync(`${LANE}/.scratch-wave3/trees/${tree}/brick-manifest.json`, "utf8"));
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

function basePayload() {
  return {
    code: PROBE_CODE,
    base_url: PROBE_BASE_URL,
    instance_id: "wave4probe-instance-1",
    endpoints: {},
    part_of: "system",
    is_behind_scaler: false,
    http_healthy: true,
    nats_connected: true,
    checks: {},
  };
}
function heartbeatPayload() {
  return {
    code: PROBE_CODE,
    base_url: PROBE_BASE_URL,
    instance_id: "wave4probe-instance-1",
    is_behind_scaler: false,
    http_healthy: true,
    nats_connected: true,
    checks: {},
  };
}

async function withProof(payload, mode, identity) {
  if (mode === "absent") return payload;
  const signature = await signServicePayload({ ...payload }, identity.seed);
  const signed = { ...payload, certificate: identity.certificate, payload_signature: signature };
  if (mode === "valid") return signed;
  if (mode === "corrupt") {
    const raw = Buffer.from(signature, "base64");
    raw[10] = raw[10] ^ 0xff;
    return { ...signed, payload_signature: raw.toString("base64") };
  }
  if (mode === "half") {
    const { payload_signature, ...half } = signed;
    return half;
  }
  throw new Error(`unknown proof mode ${mode}`);
}

async function registerCall(mode, identity) {
  const payload = await withProof(basePayload(), mode, identity);
  try {
    const reply = await callNats(`pin.${PIN_INSTANCE}.service.register`, payload, { timeoutMs: 8000, natsClient: NatsClient });
    return { reply };
  } catch (e) {
    return { error: String(e.message ?? e) };
  }
}

async function heartbeatSend(mode, identity) {
  const payload = await withProof(heartbeatPayload(), mode, identity);
  await NatsClient.publishEphemeralLossy(`pin.${PIN_INSTANCE}.service.heartbeat`, payload);
  await sleep(1500);
  return { sent: true };
}

/** Row probe tolerant of the RED world: the certified columns do not exist
 *  yet — the missing column IS the red evidence, never a crash. */
async function rowProbe(pool) {
  const cols = await pool.query(
    "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='service_registry' AND column_name IN ('certified','certification_detail')",
  );
  const have = new Set(cols.rows.map((r) => r.column_name));
  if (have.size < 2) {
    const r = await pool.query("SELECT updated_at, last_health_check_at, status, service_version FROM public.service_registry WHERE code=$1 LIMIT 1", [PROBE_CODE]);
    return r.rows[0] ? { ...r.rows[0], certified: "COLUMN_MISSING", certification_detail: null } : null;
  }
  const r = await pool.query("SELECT certified, certification_detail, updated_at, last_health_check_at, status, service_version, instance_id FROM public.service_registry WHERE code=$1 LIMIT 1", [PROBE_CODE]);
  return r.rows[0] ?? null;
}

async function main() {
  const pool = await wireCodec();

  // probe — the pinned subscriber must answer a malformed register with a
  // typed rejection (proves liveness + pinned deliverability)
  try {
    const reply = await callNats(`pin.${PIN_INSTANCE}.service.register`, { nonsense: true }, { timeoutMs: 8000, natsClient: NatsClient });
    emit("probe", { typed: reply && reply.registered === false && typeof reply.error === "string" });
  } catch (e) {
    emit("probe", { typed: false, error: String(e.message ?? e) });
  }

  // genuine enrollment — the runtime identity is born in-process
  const keypair = await generateRuntimeKeypair();
  const manifest = loadManifest("specbrick");
  const request = await buildEnrollmentRequest(manifest, keypair);
  const response = await enrollmentRequest(request, 10000, NATS_URL);
  if (response === null) {
    emit("enroll", { issued: false, error: "timeout" });
    process.exit(1);
  }
  if (!response.ok) {
    emit("enroll", { issued: false, error: response.error_code });
    process.exit(1);
  }
  // normalize bigint-revived numeric fields once (wire ext-json) — Numbers
  // are the canonical form for the verification math by contract
  const certificate = JSON.parse(JSON.stringify(response.certificate, (k, v) => (typeof v === "bigint" ? Number(v) : v)));
  const identity = { seed: keypair.seed, certificate };
  emit("enroll", { issued: true, module_code: certificate.module_code });

  await pool.query("DELETE FROM public.service_registry WHERE code=$1", [PROBE_CODE]);

  // SCENE 1 — valid proof
  const reg1 = await registerCall("valid", identity);
  await sleep(1500);
  const row1 = await rowProbe(pool);
  emit("scene1", { ...reg1, row: row1 });

  // SCENE 2 — corrupted signature
  const stamp1 = row1 ? String(row1.updated_at) : null;
  const reg2 = await registerCall("corrupt", identity);
  await sleep(1200);
  const row2 = await rowProbe(pool);
  emit("scene2", { ...reg2, row: row2, prior_stamp: stamp1 });

  // SCENE 3 — half proof
  const reg3 = await registerCall("half", identity);
  await sleep(1200);
  const row3 = await rowProbe(pool);
  emit("scene3", { ...reg3, row: row3, prior_stamp: stamp1 });

  // SCENE 4 — no proof (observe-mode)
  const reg4 = await registerCall("absent", identity);
  await sleep(1500);
  const row4 = await rowProbe(pool);
  emit("scene4", { ...reg4, row: row4 });

  // SCENE 5 — corrupted heartbeat frozen, genuine advances
  const stamp0 = row4 ? String(row4.last_health_check_at) : null;
  await sleep(2200);
  await heartbeatSend("corrupt", identity);
  const rowBad = await rowProbe(pool);
  await heartbeatSend("valid", identity);
  const rowGood = await rowProbe(pool);
  emit("scene5", {
    stamp0,
    after_bad: rowBad ? String(rowBad.last_health_check_at) : null,
    after_good: rowGood ? String(rowGood.last_health_check_at) : null,
  });

  await pool.query("DELETE FROM public.service_registry WHERE code=$1", [PROBE_CODE]);
  emit("done", {});
  process.exit(0);
}

main().catch((e) => {
  emit("driver_error", { error: String(e.message ?? e), stack: String(e.stack ?? "").slice(0, 400) });
  process.exit(1);
});
