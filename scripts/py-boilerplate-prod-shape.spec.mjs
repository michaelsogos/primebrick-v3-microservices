#!/usr/bin/env node
/**
 * py-boilerplate-prod-shape.spec.mjs — W-CONV.2 end-user contract:
 * the python brick CAN be built as a production image and booted in
 * production shape — the capability `dev-stack start --uat` wires into
 * the fleet pipeline. What "production shape" means, measurably:
 *
 *   1. VENDORING: `node scripts/deploy-python-service.mjs py-boilerplate`
 *      produces a self-contained build context — the brick payload plus the
 *      three product libraries physically copied in (the python mirror of
 *      the TS `pnpm deploy` artifact path), never a mount, never a reference
 *      outside the context.
 *   2. BUILD: the image builds from that context alone — syntax-enforced at
 *      build time (compileall gate), never a booting-time surprise.
 *   3. ZERO-MOUNT BOOT: the container runs with ZERO bind mounts, no host
 *      ports, nothing but env — and it actually boots, because the libraries
 *      are inside the image. A boot failure here is the vendoring lie.
 *   4. REGISTRY + PIN: the instance registers with the bare service code and
 *      answers the instance-pin through the fabric edge exactly — production
 *      citizenship, not a degraded form of it.
 *   5. FRONTEND ASSETS: the brick's own module asset serves through the pin —
 *      proof the fe/ tree is inside the image and the boot-time build ran.
 *
 * The verification container is a measurement load by construction: group
 * prime-bricks-specs (ratified taxonomy), ephemeral — destroyed in the SAME
 * spec run that creates it (the probe-dead lesson: a resource dies in the
 * command that births it). The python py_boilerplate is NOT a standing UAT
 * citizen — mirroring the TS py_boilerplate, absent from the UAT brick table:
 * the template is not fleet, the capability is.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const CONSTELLATION = resolve(HERE, "..", "..").replace(/\\/g, "/");
const USV3 = resolve(HERE, "..").replace(/\\/g, "/");
const CONTEXT = `${CONSTELLATION}/temp/deploy-out/py-boilerplate`;
const IMAGE = "primebrick-py-boilerplate:prod-verify";
const CONTAINER = "prodspec-boilerplate-py";
const GROUP_SPECS = "prime-bricks-specs";

function shq(bin, args, opts = {}) {
  const r = spawnSync(bin, args, { encoding: "utf8", timeout: 30000, windowsHide: true, ...opts });
  if (r.status !== 0 && !opts.allowFail) {
    throw new Error(`${bin} ${args[0] ?? ""} rc=${r.status}: ${(r.stderr ?? r.stdout ?? "").slice(0, 300)}`);
  }
  return (r.stdout ?? "").trim();
}
function docker(args, allowFail = false) {
  return shq("docker", args, { allowFail });
}
function psql(sql) {
  return shq("docker", ["exec", "primebrick-postgres-18", "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c", sql]);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0, failed = 0;
const failures = [];
async function check(name, fn) {
  try { await fn(); passed++; console.log(`  ok ${passed + failed}. ${name}`); }
  catch (e) { failed++; failures.push(`${name}: ${e.message}`); console.log(`  FAIL ${name} — ${e.message.split("\n")[0]}`); }
}

async function edgeBase() {
  for (const port of [3001, 3090]) {
    try {
      const r = spawnSync("curl", ["-s", "-o", "NUL", "-w", "%{http_code}", "--max-time", "3", `http://localhost:${port}/health`], { encoding: "utf8" });
      const code = (r.stdout ?? "").trim();
      if (code.startsWith("2") || code === "401" || code === "404") return `http://localhost:${port}`;
    } catch { /* next */ }
  }
  throw new Error("nessun edge lancelot vivo su localhost:3001 ne' :3090");
}

const JAR = `prodspec-cookies-${process.pid}.txt`;
async function httpGet(url, headers = {}) {
  const args = ["-s", "-w", "\n%{http_code}", "--max-time", "6", "-b", JAR];
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === "cookie") continue;
    args.push("-H", `${k}: ${v}`);
  }
  args.push(url);
  const r = spawnSync("curl", args, { encoding: "utf8" });
  const out = (r.stdout ?? "").trimEnd();
  const idx = out.lastIndexOf("\n");
  return { body: out.slice(0, idx), status: parseInt(out.slice(idx + 1), 10) };
}

console.log("=== py-boilerplate PRODUCTION-SHAPE spec (W-CONV.2) ===");
console.log(`constellation: ${CONSTELLATION}`);

// Lezione probe-dead: il container di misura muore SEMPRE, anche a spec rotta.
// finally di processo — registrato prima di qualunque fase.
let containerAlive = false;
function cleanup() {
  if (containerAlive) {
    spawnSync("docker", ["rm", "-f", CONTAINER], { stdio: "pipe", windowsHide: true });
    containerAlive = false;
  }
  spawnSync("node", ["-e", `require('fs').rmSync(${JSON.stringify(JAR)},{force:true})`], { windowsHide: true });
}
process.on("exit", cleanup);
// Idempotenza: un residuo di una corsa precedente muore subito.
docker(["rm", "-f", CONTAINER], true);

let EDGE;
await check("edge lancelot raggiungibile (qualunque replica)", async () => {
  EDGE = await edgeBase();
  console.log(`    edge: ${EDGE}`);
});

// ── fase 1: vendoring — l'artefatto auto-contenuto ─────────────────────────
await check("vendoring: deploy-python-service.mjs produce il contesto in temp/deploy-out", async () => {
  const r = spawnSync("node", [`${USV3}/scripts/deploy-python-service.mjs`, "py-boilerplate"], {
    encoding: "utf8", cwd: USV3, timeout: 120000,
  });
  assert.equal(r.status, 0, `vendoring rc=${r.status}: ${(r.stderr ?? r.stdout ?? "").slice(0, 300)}`);
  assert.ok(existsSync(`${CONTEXT}/Dockerfile`), "Dockerfile mancante nel contesto");
});

await check("contesto auto-contenuto: le tre librerie fisicamente dentro, payload completo", async () => {
  for (const probe of [
    "libs/sdk/src/primebrick_sdk/create_microservice.py",
    "libs/dal/src/primebrick_dal/executor.py",
    "libs/core/src/primebrick_core/ext_json.py",
    "src/py_boilerplate/__main__.py",
    "fe/boilerplate-pages.js",
    "dev_watch.py",
  ]) {
    assert.ok(existsSync(`${CONTEXT}/${probe}`), `${probe} assente — il contesto non e' auto-contenuto`);
  }
  assert.ok(existsSync(`${CONTEXT}/db-meta`), "db-meta assente");
});

// ── fase 2: build — l'immagine nasce dal solo contesto ─────────────────────
await check("docker build dal contesto vendored — compileall gate incluso", async () => {
  const r = spawnSync("docker", ["build", "--target", "runtime", "-t", IMAGE, CONTEXT], {
    encoding: "utf8", timeout: 600000,
  });
  assert.equal(r.status, 0, `build rc=${r.status}: ${(r.stderr ?? "").slice(-400)}`);
});

await check("l'immagine porta le librerie vendored nel layout che PYTHONPATH dichiara", async () => {
  // Verita' dell'artefatto (non comportamento): l'immagine DEVE contenere i
  // sorgenti vendored dove il suo stesso PYTHONPATH li cerca — la seam rotta
  // /libs-vs-/app/libs morirebbe qui anche prima del boot.
  const probe = docker(["run", "--rm", "--entrypoint", "python", IMAGE,
    "-c", "import os,sys; sys.exit(0 if os.path.exists('/app/libs/sdk/src/primebrick_sdk/create_microservice.py') else 1)"], true);
  const rc = spawnSync("docker", ["run", "--rm", "--entrypoint", "python", IMAGE,
    "-c", "import os; raise SystemExit(0 if os.path.exists('/app/libs/sdk/src/primebrick_sdk/create_microservice.py') else 1)"], { encoding: "utf8" });
  assert.equal(rc.status, 0, `/app/libs/sdk/src/primebrick_sdk assente nell'immagine — vendoring o PYTHONPATH incoerenti`);
});

// ── fase 3: boot zero-mount — la forma produzione vera ─────────────────────
await check("boot: container zero-mount, zero porte host, e' in esecuzione", async () => {
  const run = spawnSync("docker", ["run", "-d", "--name", CONTAINER,
    "--label", `com.docker.compose.project=${GROUP_SPECS}`,
    "--network", "primebrick-infra-net",
    "--restart", "unless-stopped",
    "-e", "DATABASE_URL=postgres://primebrick:primebrick_dev@postgres:5432/primebrick",
    "-e", `PRIMEBRICK_ADVERTISE_URL=http://${CONTAINER}:3020`,
    IMAGE], { encoding: "utf8" });
  assert.equal(run.status, 0, `docker run rc=${run.status}: ${(run.stderr ?? "").slice(0, 240)}`);
  containerAlive = true;
  for (let i = 0; i < 45; i++) {
    const running = docker(["inspect", "-f", "{{.State.Running}}", CONTAINER], true);
    if (running === "true") {
      const health = docker(["exec", CONTAINER, "python", "-c",
        "import urllib.request; print(urllib.request.urlopen('http://localhost:3020/health', timeout=5).status)"], true);
      if (health === "200") return;
    }
    const exited = docker(["inspect", "-f", "{{.State.Status}}", CONTAINER], true);
    if (exited === "exited" || exited === "dead") {
      const logs = docker(["logs", "--tail", "20", CONTAINER], true) ?? "";
      throw new Error(`container morto al boot — log: ${logs.slice(-400)}`);
    }
    await sleep(1500);
  }
  throw new Error("health 200 mai raggiunto entro ~60s — il boot zero-mount non regge");
});

await check("FORMA: zero bind mount, zero porte host pubblicate, gruppo specs — la forma produzione esatta", async () => {
  const cfg = JSON.parse(docker(["inspect", CONTAINER]))[0];
  const binds = (cfg.Mounts ?? []).filter((m) => m.Type === "bind");
  assert.equal(binds.length, 0, `bind mounts presenti: ${binds.map((b) => `${b.Source}->${b.Destination}`).join(" ; ")} — la produzione non monta NULLA`);
  const ports = cfg.HostConfig?.PortBindings ?? {};
  const published = Object.keys(ports).filter((k) => Array.isArray(ports[k]) && ports[k].length);
  assert.equal(published.length, 0, `porte host pubblicate: ${published.join(",")} — l'edge e' l'unica porta della flotta`);
  assert.equal(cfg.Config?.Labels?.["com.docker.compose.project"], GROUP_SPECS, "gruppo errato");
  assert.equal(cfg.Config.Image, IMAGE, "immagine errata");
});

// ── fase 4: registrazione + cittadinanza pin ────────────────────────────────
let IID;
await check("registrazione: riga online con codice servizio puro e instance identity propria", async () => {
  const short = docker(["inspect", "-f", "{{.Id}}", CONTAINER]).slice(0, 12);
  for (let i = 0; i < 30; i++) {
    const rows = psql("select instance_id from service_registry where code='py_boilerplate' and status='online'").split("\n").filter(Boolean);
    if (rows.includes(short)) { IID = short; break; }
    await sleep(1500);
  }
  assert.ok(IID, `istanza ${short} mai registrata online — la registrazione produzione non funziona`);
  const url = psql(`select base_url from service_registry where code='py_boilerplate' and instance_id='${IID}'`);
  assert.equal(url, `http://${CONTAINER}:3020`, `base_url ${url} — advertise override non onorato in produzione`);
});

let COOKIE = "";
const WORKER_IDX = 78;
const FE_DIR = process.env.FE_V3_DIR ?? "D:/git/primebrick/primebrick-fe-v3";
await check("attore e2e effimero mintato + login reale → cookie di sessione", async () => {
  const mint = spawnSync("bun", ["-e",
    `const m = await import("./src/e2e/helpers/test-users.ts"); const a = await m.createE2eWorkerAdminActor(${WORKER_IDX}); console.log(JSON.stringify(a));`],
    { encoding: "utf8", cwd: FE_DIR, timeout: 60000 });
  assert.equal(mint.status, 0, `mint fallito: ${(mint.stderr ?? "").slice(0, 240)}`);
  const creds = JSON.parse((mint.stdout ?? "").trim().split("\n").pop());
  const login = spawnSync("curl", ["-s", "-c", JAR, "-o", "NUL", "-w", "%{http_code}", "--max-time", "8",
    "-H", "content-type: application/json",
    "-d", JSON.stringify({ username: creds.username, password: creds.password }),
    `${EDGE}/api/v1/auth/login`], { encoding: "utf8" });
  assert.equal((login.stdout ?? "").trim(), "200", `login status ${(login.stdout ?? "").trim()}`);
  COOKIE = "jar";
});

await check("pin end-to-end attraverso l'edge: l'istanza produzione risponde ESATTAMENTE al pin (2 volte)", async () => {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = await httpGet(`${EDGE}/svc/py_boilerplate/health`, { "x-pb-instance-pin": IID, cookie: COOKIE });
    assert.equal(r.status, 200, `tentativo ${attempt}: status ${r.status} — ${r.body.slice(0, 160)}`);
    assert.equal(JSON.parse(r.body).instance_id, IID, `tentativo ${attempt}: servito da altra istanza — il pin non instrada in produzione`);
  }
});

await check("pin bogus → 502 esplicito, mai riconsegna silenziosa", async () => {
  const r = await httpGet(`${EDGE}/svc/py_boilerplate/health`, { "x-pb-instance-pin": "000000000000", cookie: COOKIE });
  assert.equal(r.status, 502, `status ${r.status}`);
  assert.ok(r.body.includes("PIN_INSTANCE_UNAVAILABLE"), `internal_code mancante: ${r.body.slice(0, 160)}`);
});

// ── fase 5: l'asset frontend del brick e' dentro l'immagine ────────────────
await check("module-assets: boilerplate-pages.js servito attraverso il pin — fe/ e' nel build produzione", async () => {
  const r = await httpGet(`${EDGE}/svc/py_boilerplate/api/v1/module-assets/boilerplate-pages.js`, { "x-pb-instance-pin": IID, cookie: COOKIE });
  assert.equal(r.status, 200, `asset status ${r.status} — fe/ non e' entrata nell'immagine o il build boot-time non gira in slim`);
  assert.ok(r.body.length > 40, `asset troppo corto (${r.body.length}B) — contenuto sospetto`);
});

// teardown attore effimero — la macchina sanctioned inverte il mint
try {
  spawnSync("bun", ["-e",
    `const m = await import("./src/e2e/helpers/test-users.ts"); await m.destroyE2eWorkerAdminActor(${WORKER_IDX});`],
    { encoding: "utf8", cwd: FE_DIR, timeout: 60000 });
} catch { /* attore effimero per design */ }

// ── esito ────────────────────────────────────────────────────────────────────
console.log(`\n=== esito: ${passed} ok, ${failed} falliti ===`);
if (failures.length) { for (const f of failures) console.log(`  FAIL — ${f}`); process.exit(1); }
console.log("forma produzione del brick python: PROVATA");
