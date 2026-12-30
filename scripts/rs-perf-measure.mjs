/**
 * RS-H1 performance measurement harness — production-shaped boot/memory/
 * latency/throughput of the same logical brick in rust vs python, plus the
 * typescript platform baseline on herald.email_template (declared different
 * entity shape — fixed-cost dominated measurement, honest framing).
 *
 * Protocol: ratified wake-measurement doctrine — OWN instances, never the
 * shared stack (DECISIONS misura-wake). Every container this harness spawns
 * is named rsperf-* and dies in teardown, even on failure.
 *
 * Run — inside the governed specbox, actor creds injected:
 *   MSYS_NO_PATHCONV=1 docker run --rm --network primebrick-infra-net \
 *     -v /var/run/docker.sock:/var/run/docker.sock \
 *     -v /mnt/host/d/git/primebrick:/mnt/host/d/git/primebrick \
 *     -e PERF_ACTOR_USER -e PERF_ACTOR_PASS \
 *     -w /mnt/host/d/git/primebrick/_lanes/rs/primebrick-us-v3 \
 *     primebrick-us-specbox:dev \
 *     bun scripts/rs-perf-measure.mjs
 */
import { execFileSync, spawnSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";

const EDGE = "http://lancelot:3001";
const NET = "primebrick-infra-net";
const REPS = 3;
const CREATE_N = 200, READ_N = 1000, UPDATE_N = 200;
const CONCURRENCY = 10, THROUGHPUT_SECS = 15;

const USER = process.env.PERF_ACTOR_USER;
const PASS = process.env.PERF_ACTOR_PASS;
if (!USER || !PASS) { console.error("PERF_ACTOR_USER/PERF_ACTOR_PASS required"); process.exit(2); }

const shq = (bin, args, opts = {}) =>
  execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const docker = (args, allowFail = false) => {
  try { return shq("docker", args); } catch (e) { if (allowFail) return null; throw e; }
};

/* measurement targets — the SAME logical brick (test_item) in the three
 * languages, production-shaped images, own instances. The TS comparator is
 * the typescript boilerplate itself: zero NATS subscriptions (placeholder
 * onReady), so no fleet-queue disturbance — herald was rejected for exactly
 * that reason (JetStream durable consumers would steal fleet mail work). */
const TARGETS = {
  rs_boilerplate: {
    lang: "rust", image: "primebrick-rs-boilerplate:uat", container: "rsperf-rs",
    service: "boilerplate", entity: "test_item", port: 3020,
    payload: (i, tag) => ({ entity: { name: `perf-${tag}-${i}`, note: "perf measurement row", enabled: true } }),
    updatePayload: () => ({ note: `perf-updated-${Date.now()}` }),  /* fields only — uuid/version injected at call time */
  },
  py_boilerplate: {
    lang: "python", image: "primebrick-py-boilerplate:prod-verify", container: "rsperf-py",
    service: "boilerplate", entity: "test_item", port: 3020,
    payload: (i, tag) => ({ entity: { name: `perf-${tag}-${i}`, note: "perf measurement row", enabled: true } }),
    updatePayload: () => ({ note: `perf-updated-${Date.now()}` }),  /* fields only — uuid/version injected at call time */
  },
  ts_boilerplate: {
    lang: "typescript", image: "primebrick-boilerplate:uat-3b284baaee03", container: "rsperf-ts",
    service: "boilerplate", entity: "test_item", port: 3020,
    payload: (i, tag) => ({ entity: { name: `perf-${tag}-${i}`, note: "perf measurement row", enabled: true } }),
    updatePayload: () => ({ note: `perf-updated-${Date.now()}` }),  /* fields only — uuid/version injected at call time */
  },
};

const report = {
  measured_at: new Date().toISOString(),
  edge: "http://lancelot:3001 (in-network edge, production path)",
  actor_class: "ephemeral-user-session",
  comparison_frame: "same logical brick (boilerplate/test_item) in the three languages — all three production images register under service code `boilerplate` (the designation inversion is not yet live in any of the three production images — measured live in service_registry 2026-12-30), instances distinguished by exact pin",
  bricks: {},
};

function cleanup() {
  for (const t of Object.values(TARGETS)) {
    spawnSync("docker", ["rm", "-f", t.container], { stdio: "pipe" });
  }
}
process.on("exit", cleanup);
/* pre-clean fossils of crashed runs */
cleanup();

/* ---------- governed spawn env (dev-stack-uat.mjs reconcileBrick shape) ---------- */
function governedEnv(t) {
  return [
    "DATABASE_URL=postgres://primebrick:primebrick_dev@postgres:5432/primebrick",
    "PRIMEBRICK_MIGRATION_TRUST=dev",
    `PRIMEBRICK_ADVERTISE_URL=http://${t.container}:${t.port}`,
    "FORCE_COLOR=1",
  ];
}

/* ---------- auth ---------- */
async function login() {
  const r = await fetch(`${EDGE}/api/v1/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: USER, password: PASS }),
  });
  if (r.status !== 200) throw new Error(`login ${r.status}`);
  const setc = r.headers.get("set-cookie") ?? "";
  const m = setc.match(/access_token=([^;]+)/);
  if (!m) {
    const body = await r.json().catch(() => ({}));
    if (body?.access_token) return body.access_token;
    throw new Error("no access_token in login response");
  }
  return m[1];
}
let TOKEN = "";

function headers(pin) {
  return { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", "x-pb-instance-pin": pin };
}

async function call(method, url, body, pin) {
  const t0 = performance.now();
  const r = await fetch(url, {
    method, headers: headers(pin),
    body: body ? JSON.stringify(body) : undefined,
  });
  const dt = performance.now() - t0;
  const text = await r.text();
  return { status: r.status, ms: dt, text };
}

/* ---------- boot measurement: down-to-up per ratified protocol ---------- */
async function measureBoot(key, t) {
  const boots = [];
  for (let rep = 0; rep < REPS; rep++) {
    docker(["stop", t.container], true);
    for (let i = 0; i < 60; i++) {
      const st = docker(["inspect", t.container, "--format", "{{.State.Running}}"], true);
      if (st === "false") break;
      await sleep(500);
    }
    const t0 = performance.now();
    docker(["start", t.container]);
    let healthy = false;
    while (performance.now() - t0 < 120000) {
      try {
        const r = await fetch(`${EDGE}/svc/${t.service}/health`, { headers: headers(t.container) });
        if (r.status === 200) {
          const body = await r.json();
          if (body.instance_id === t.container) { healthy = true; break; }
        }
      } catch { /* edge transient during boot */ }
      await sleep(400);
    }
    const dt = performance.now() - t0;
    if (!healthy) throw new Error(`${key} never went healthy through edge within 120s`);
    boots.push(Math.round(dt));
    console.log(`    ${key} boot rep${rep + 1}: ${Math.round(dt)}ms`);
  }
  return boots;
}

/* ---------- rss sampling ---------- */
function sampleRssMb(container) {
  const out = docker(["stats", container, "--no-stream", "--format", "{{.MemUsage}}"], true);
  if (!out) return null;
  const m = out.match(/^([\d.]+)\s*([KMGT]i?B)/i);
  if (!m) return null;
  let v = parseFloat(m[1]);
  const u = m[2].toUpperCase();
  if (u.startsWith("K")) v /= 1024;
  else if (u.startsWith("G")) v *= 1024;
  else if (u.startsWith("T")) v *= 1024 * 1024;
  return Math.round(v * 100) / 100;
}

/* ---------- latency ---------- */
function percentile(sorted, p) {
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

async function measureLatency(key, t) {
  const ent = t.entity;
  const base = `${EDGE}/svc/${t.service}/api/v1/entities/${ent}`;
  const tag = `${key.replace("_", "")}-${Date.now().toString(36)}`;
  const creates = [];
  const ids = [];
  for (let i = 0; i < CREATE_N; i++) {
    const r = await call("POST", base, t.payload(i, tag), t.container);
    if (r.status === 200 || r.status === 201) {
      creates.push(r.ms);
      try { const b = JSON.parse(r.text); ids.push(b.entity?.uuid ?? b.uuid ?? b.data?.uuid); } catch { /* skip */ }
    } else if (i === 0) {
      throw new Error(`${key} first create ${r.status}: ${r.text.slice(0, 200)}`);
    }
  }
  if (ids.length < CREATE_N * 0.9) throw new Error(`${key} create yield too low: ${ids.length}/${CREATE_N}`);
  const reads = [];
  for (let i = 0; i < READ_N; i++) {
    const id = ids[i % ids.length];
    const r = await call("GET", `${base}/${id}`, null, t.container);
    if (r.status === 200) reads.push(r.ms);
  }
  const updates = [];
  for (let i = 0; i < UPDATE_N; i++) {
    const id = ids[i % ids.length];
    const cur = await call("GET", `${base}/${id}`, null, t.container);
    let ver = null;
    try { const pj = JSON.parse(cur.text); ver = pj.entity?.version ?? pj.version ?? pj.data?.version; } catch { /* skip */ }
    const body = { entity: { ...t.updatePayload(), uuid: id, version: ver } };
    const r = await call("PUT", `${base}/${id}`, body, t.container);
    if (r.status === 200) updates.push(r.ms);
  }
  const pack = (arr) => {
    const s = [...arr].sort((a, b) => a - b);
    return {
      samples: arr.length,
      samples_ms: arr.map((v) => Math.round(v * 100) / 100),
      p50: Math.round(percentile(s, 50) * 100) / 100,
      p95: Math.round(percentile(s, 95) * 100) / 100,
      p99: Math.round(percentile(s, 99) * 100) / 100,
    };
  };
  return { create: pack(creates), read: pack(reads), update: pack(updates), ids };
}

/* ---------- throughput ---------- */
async function measureThroughput(key, t, ids) {
  const reps = [];
  const ent = t.entity;
  const base = `${EDGE}/svc/${t.service}/api/v1/entities/${ent}`;
  for (let rep = 0; rep < REPS; rep++) {
    let count = 0;
    const end = Date.now() + THROUGHPUT_SECS * 1000;
    const worker = async () => {
      while (Date.now() < end) {
        const id = ids[Math.floor(Math.random() * ids.length)];
        try {
          const r = await fetch(`${base}/${id}`, { headers: headers(t.container) });
          if (r.status === 200) count++;
          await r.text();
        } catch { /* transient */ }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    reps.push(Math.round((count / THROUGHPUT_SECS) * 10) / 10);
    console.log(`    ${key} throughput rep${rep + 1}: ${reps[reps.length - 1]} rps`);
  }
  return reps;
}

/* ============ main ============ */
console.log("RS-H1 performance measurement — production-shaped own instances");
TOKEN = await login();
console.log("  login ok");

for (const [key, t] of Object.entries(TARGETS)) {
  const args = ["create", "--name", t.container, "--hostname", t.container,
    "--network", NET, "--label", "com.docker.compose.project=prime-bricks-dev"];
  for (const kv of governedEnv(t)) args.push("-e", kv);
  args.push(t.image);
  docker(["rm", "-f", t.container], true);
  shq("docker", args);
  console.log(`  ${key}: container created (stopped) from ${t.image}`);
}

for (const [key, t] of Object.entries(TARGETS)) {
  console.log(`  measuring ${key} (${t.lang})`);
  const brick = { lang: t.lang, pin_instance: t.container };
  brick.boot_ms = await measureBoot(key, t);
  await sleep(30000);
  const idleSamples = [];
  for (let i = 0; i < REPS; i++) { idleSamples.push(sampleRssMb(t.container)); await sleep(1500); }
  brick.rss_idle_mb = idleSamples;
  const lat = await measureLatency(key, t);
  brick.latency = { create: lat.create, read: lat.read, update: lat.update };
  brick.throughput_rps = await measureThroughput(key, t, lat.ids);
  const peakSamples = [];
  for (let i = 0; i < REPS; i++) { peakSamples.push(sampleRssMb(t.container)); await sleep(1500); }
  brick.rss_peak_mb = peakSamples;
  report.bricks[key] = brick;
  console.log(`  ${key} done — p50 read ${brick.latency.read.p50}ms`);
}

mkdirSync("scripts/out", { recursive: true });
writeFileSync("scripts/out/rs-perf-report.json", JSON.stringify(report, null, 1));
console.log("\nreport written: scripts/out/rs-perf-report.json");
cleanup();
console.log("teardown complete — rsperf containers removed");
