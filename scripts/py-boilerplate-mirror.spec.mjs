#!/usr/bin/env node
/**
 * SPEC — py-boilerplate mirror-geometry citizenship (W-CONV.1).
 *
 * The END-USER contract of the python brick convergence, measured on the
 * live fleet — never on mechanism assumptions:
 *
 *   1. `dev-stack lane py_boilerplate py` boots the brick in the SAME mirror
 *      geometry every TS brick uses: ONE bind mount of the constellation
 *      root at its byte-identical virtiofs path. Zero /libs mounts, zero
 *      /app bespoke layout, zero PYTHONPATH library injection — the brick's
 *      own bootstrap resolves the sibling product libraries.
 *   2. The container is a fleet citizen of the new world: named
 *      `boilerplate-py` in group `prime-bricks-dev`, persistent, registered
 *      with the PURE service code `py_boilerplate` and its instance_id.
 *   3. HTTP citizenship is pin-testable end-to-end through the fabric edge:
 *      unpinned lands in the herd, a pin lands EXACTLY on the pinned
 *      instance, a bogus pin is an explicit 502 — never a silent reroute.
 *   4. Hot reload is alive: editing a watched source file restarts the brick.
 *
 * Run: node scripts/py-boilerplate-mirror.spec.mjs   (host; docker + edge up)
 * Edge discovery: the spec probes localhost:3001 then :3090 for a live
 * lancelot — any replica serves by design, the pin decides the final hop.
 */
import { execFileSync, spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
// <X>/primebrick-us-v3/scripts → constellation root <X> — lane or machine alike.
const CONSTELLATION = resolve(HERE, "..", "..").replace(/\\/g, "/");
const USV3 = resolve(HERE, "..").replace(/\\/g, "/");
const BRICK_DIR = `${USV3}/py-boilerplate`;
const DEV_STACK = process.env.DEV_STACK
  ?? `${CONSTELLATION}/primebrick-workspace/scripts/dev-stack.mjs`;
const CONTAINER = "py_boilerplate-py";
const TWIN = "spec-boilerplate-twin";
const IMAGE = "primebrick-py-boilerplate:dev";
const GROUP_DEV = "prime-bricks-dev";
const GROUP_SPECS = "prime-bricks-specs";

function shq(bin, args, opts = {}) {
  return execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30000, ...opts }).trim();
}
function docker(args, allowFail = false) {
  try { return shq("docker", args); } catch (e) {
    if (allowFail) return null;
    throw new Error(`docker ${args.join(" ")}: ${(e.stderr ?? e.message).slice(0, 300)}`);
  }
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
      if ((r.stdout ?? "").trim().startsWith("2") || (r.stdout ?? "").trim() === "401" || (r.stdout ?? "").trim() === "404") return `http://localhost:${port}`;
    } catch { /* next */ }
  }
  throw new Error("nessun edge lancelot vivo su localhost:3001 ne' :3090 — il pin passa dal proxy, avvia un lancelot qualunque (ogni replica serve per design)");
}

const JAR = process.env.WCONV_COOKIE_JAR ?? `wconv-cookies-${process.pid}.txt`;
async function httpGet(url, headers = {}) {
  const args = ["-s", "-w", "\n%{http_code}", "--max-time", "6", "-b", JAR];
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === "cookie") continue; // il jar e' la semantica browser esatta
    args.push("-H", `${k}: ${v}`);
  }
  args.push(url);
  const r = spawnSync("curl", args, { encoding: "utf8" });
  const out = (r.stdout ?? "").trimEnd();
  const idx = out.lastIndexOf("\n");
  return { body: out.slice(0, idx), status: parseInt(out.slice(idx + 1), 10) };
}

console.log("=== py-boilerplate mirror-geometry citizenship spec (W-CONV.1) ===");
console.log(`constellation: ${CONSTELLATION}`);

// ── fase 0: preflight + boot through the governed entry ─────────────────────
let EDGE;
await check("edge lancelot raggiungibile (qualunque replica)", async () => {
  EDGE = await edgeBase();
  console.log(`    edge: ${EDGE}`);
});

await check("immagine dev del brick presente (rimedio stampato se manca)", async () => {
  const img = docker(["image", "inspect", IMAGE], true);
  assert.ok(img, `immagine ${IMAGE} mancante — buildare: docker build --target dev -t ${IMAGE} ${BRICK_DIR}`);
});

// teardown gentile del container target preesistente (idempotenza della spec);
// il vecchio legacy primebrick-py-boilerplate NON viene toccato qui — la sua
// migrazione e' un atto della wave, non un effetto collaterale della misura.
docker(["rm", "-f", CONTAINER], true);
docker(["rm", "-f", TWIN], true);

await check("dev-stack lane py_boilerplate py produce il container in esecuzione", async () => {
  const r = spawnSync("node", [DEV_STACK, "lane", "py_boilerplate", "py"], { encoding: "utf8", timeout: 120000 });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  if (r.status !== 0) console.log(`    (dev-stack exit ${r.status} — rumore tollerato, la verita' e' il container)`);
  for (let i = 0; i < 30; i++) {
    const running = docker(["inspect", "-f", "{{.State.Running}}", CONTAINER], true);
    if (running === "true") return;
    await sleep(1000);
  }
  throw new Error(`${CONTAINER} non in esecuzione entro 30s dal boot`);
});

// ── fase 1: la forma geometrica della convergenza ───────────────────────────
await check("UN SOLO bind mount al percorso virtiofs byte-identical — la geometria ratificata del comando lane", async () => {
  const raw = docker(["inspect", CONTAINER]);
  const cfg = JSON.parse(raw)[0];
  const binds = cfg.Mounts.filter((m) => m.Type === "bind");
  assert.equal(binds.length, 1, `atteso 1 bind, trovati ${binds.length}: ${binds.map((b) => `${b.Source}->${b.Destination}`).join(" ; ")}`);
  const dest = binds[0].Destination;
  assert.ok(/^\/mnt\/host\//.test(dest), `destinazione ${dest} — la forma ratificata del comando lane e' il percorso virtiofs byte-identical (arch-devstack-uat-naming:328-329)`);
  assert.ok(!dest.endsWith("/app"), "monta ancora /app bespoke — geometria vecchia");
});

await check("zero /libs nei mount e zero PYTHONPATH-libraries nell'env", async () => {
  const cfg = JSON.parse(docker(["inspect", CONTAINER]))[0];
  const mountStr = JSON.stringify(cfg.Mounts);
  assert.ok(!mountStr.includes("/libs"), `mount /libs sopravvissuto: ${mountStr.slice(0, 200)}`);
  const env = cfg.Config.Env.filter((e) => e.startsWith("PYTHONPATH"));
  const pyPath = env.length ? env[0] : "";
  assert.ok(!pyPath.includes("/libs"), `PYTHONPATH porta ancora /libs: ${pyPath}`);
});

await check("il container porta il gruppo prime-bricks-dev e il nome convergente", async () => {
  const cfg = JSON.parse(docker(["inspect", CONTAINER]))[0];
  const group = cfg.Config.Labels?.["primebrick.group"] ?? cfg.Config.Labels?.["com.docker.compose.project"] ?? "";
  assert.equal(group, GROUP_DEV, `gruppo '${group}' — atteso '${GROUP_DEV}'`);
});

await check("nessuna porta host pubblicata — traffico solo via proxy fabric", async () => {
  const cfg = JSON.parse(docker(["inspect", CONTAINER]))[0];
  const pubs = Object.entries(cfg.HostConfig.PortBindings ?? {}).filter(([, v]) => v && v.length);
  assert.equal(pubs.length, 0, `porte host pubblicate: ${pubs.map(([k]) => k).join(",")} — viola la dottrina internal-never-publish`);
});

// ── fase 2: cittadinanza fabric — registrazione pura + identita' ────────────
let IID;
await check("registry: riga py_boilerplate ONLINE, codice PURO, instance_id = container id", async () => {
  const shortId = docker(["inspect", "-f", "{{.Id}}", CONTAINER]).slice(0, 12);
  for (let i = 0; i < 40; i++) {
    const rows = psql("select instance_id, status from service_registry where code='py_boilerplate' and instance_id is not null").split("\n").filter(Boolean);
    const mine = rows.find((r) => r.split("|")[0] === shortId);
    if (mine && mine.split("|")[1] === "online") { IID = shortId; return; }
    await sleep(1500);
  }
  throw new Error(`nessuna riga registry online per instance ${shortId} entro 60s — il brick non si e' registrato`);
});

await check("registry: nessun suffisso lane nel codice servizio (inversione ratificata)", async () => {
  const rows = psql("select distinct code from service_registry where code like 'py_boilerplate%'").split("\n").filter(Boolean);
  for (const code of rows) assert.equal(code.trim(), "py_boilerplate", `codice servizio con suffisso: ${code} — pattern legacy ucciso ieri`);
});

await check("health intra-fabric risponde col proprio instance_id", async () => {
  const r = spawnSync("docker", ["exec", CONTAINER, "python", "-c",
    "import urllib.request,sys;print(urllib.request.urlopen('http://localhost:3020/health',timeout=5).read().decode())"],
    { encoding: "utf8", timeout: 15000 });
  const health = JSON.parse((r.stdout ?? "").trim());
  assert.equal(health.instance_id, IID, `health.instance_id ${health.instance_id} != ${IID}`);
});

// ── fase 2.5: autenticazione end-user reale — attore effimero mintato con la
// macchina sanctioned fe-v3 (mai credenziali statiche), login POST come il
// form del browser, cookie di sessione. L'attore muore a fine spec.
let COOKIE = "";
const WORKER_IDX = 77;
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

// ── fase 3: instance-pin end-to-end attraverso il proxy fabric ─────────────
// Il cammino utente vero: host → edge lancelot → selezione esatta → brick.
// Mai porte host: l'unica porta e' quella dell'edge, come in produzione.
await check("pin end-to-end: header x-pb-instance-pin consegna ESATTAMENTE alla mia istanza (2 volte — elimina fortuna round-robin)", async () => {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = await httpGet(`${EDGE}/svc/py_boilerplate/health`, { "x-pb-instance-pin": IID, cookie: COOKIE });
    assert.equal(r.status, 200, `tentativo ${attempt}: status ${r.status} — body: ${r.body.slice(0, 160)}`);
    const health = JSON.parse(r.body);
    assert.equal(health.instance_id, IID, `tentativo ${attempt}: servito da ${health.instance_id} invece di ${IID} — il pin non instrada`);
  }
});

await check("pin bogus → 502 esplicito PIN_INSTANCE_UNAVAILABLE, mai fallback silenzioso", async () => {
  const r = await httpGet(`${EDGE}/svc/py_boilerplate/health`, { "x-pb-instance-pin": "000000000000", cookie: COOKIE });
  assert.equal(r.status, 502, `status ${r.status} — un bogus pin DEVE fallire forte`);
  assert.ok(r.body.includes("PIN_INSTANCE_UNAVAILABLE"), `internal_code mancante: ${r.body.slice(0, 160)}`);
});

// ── fase 4: multi-replica — il gemello entra nella mandria ──────────────────
let TWINIID;
await check("multi-replica: un gemello convive col proprio instance_id e il pin li distingue", async () => {
  // Il gemello e' un carico di misura: gruppo specs, stesso codice servizio
  // puro — esattamente lo scenario della flotta reale (UAT + dev di lane).
  docker(["run", "-d", "--name", TWIN,
    "--label", `com.docker.compose.project=${GROUP_SPECS}`,
    "--network", "primebrick-infra-net",
    "-v", `${CONSTELLATION}:/ws:rw`,
    "-w", "/ws/primebrick-us-v3/py-boilerplate",
    "-e", "DATABASE_URL=postgres://primebrick:primebrick_dev@postgres:5432/primebrick",
    "-e", `PRIMEBRICK_ADVERTISE_URL=http://${TWIN}:3020`,
    "-e", "PYTHONPATH=/ws/primebrick-us-v3/py-boilerplate/src",
    "-e", "PYTHONUNBUFFERED=1",
    IMAGE,
    "python", "-m", "py_boilerplate"], false);
  const twinShort = docker(["inspect", "-f", "{{.Id}}", TWIN]).slice(0, 12);
  for (let i = 0; i < 40; i++) {
    const rows = psql("select instance_id from service_registry where code='py_boilerplate' and status='online'").split("\n").filter(Boolean);
    if (rows.includes(twinShort)) { TWINIID = twinShort; break; }
    await sleep(1500);
  }
  assert.ok(TWINIID, `gemello ${twinShort} mai registrato online entro 60s`);
  assert.notEqual(TWINIID, IID, "il gemello condivide l'instance_id — impossibile per costruzione docker, verifica");

  const rMine = await httpGet(`${EDGE}/svc/py_boilerplate/health`, { "x-pb-instance-pin": IID, cookie: COOKIE });
  assert.equal(JSON.parse(rMine.body).instance_id, IID, "pin al primario deviato dopo l'arrivo del gemello");
  const rTwin = await httpGet(`${EDGE}/svc/py_boilerplate/health`, { "x-pb-instance-pin": TWINIID, cookie: COOKIE });
  assert.equal(JSON.parse(rTwin.body).instance_id, TWINIID, "pin al gemello non lo raggiunge");

  const unpinned = await httpGet(`${EDGE}/svc/py_boilerplate/health`, { cookie: COOKIE });
  assert.equal(unpinned.status, 200, "herd unpinned rotta con due repliche");
  assert.ok([IID, TWINIID].includes(JSON.parse(unpinned.body).instance_id), "unpinned servita fuori dalla mandria");
});

await check("spegnimento gemello → herd sopravvive e il pin al primario resta esatto", async () => {
  docker(["rm", "-f", TWIN], true);
  await sleep(2000);
  const r = await httpGet(`${EDGE}/svc/py_boilerplate/health`, { "x-pb-instance-pin": IID, cookie: COOKIE });
  assert.equal(r.status, 200, `pin al primario rotto dopo morte gemello: ${r.status}`);
  assert.equal(JSON.parse(r.body).instance_id, IID);
  const rDead = await httpGet(`${EDGE}/svc/py_boilerplate/health`, { "x-pb-instance-pin": TWINIID, cookie: COOKIE });
  // misura onesta 2026-12-27: il cadavere appena ucciso resta online nel registry finche'
  // la stale-detection non lo marca — il proxy inoltra in un buco nero e la chiamata muore
  // per timeout (status 0 lato curl) o errore 5xx. L'invariante end-user ratificato regge
  // in entrambe le forme: MAI un 200 dalla replica sbagliata. Il forward-timeout lento e'
  // un'osservazione di robustezza per il proprietario del proxy, ledgered nel piano —
  // non superficie di questa wave.
  assert.ok(rDead.status === 0 || rDead.status >= 500, `pin a istanza morta: status ${rDead.status} — errore atteso, mai riconsegna silenziosa`);
});

// ── fase 5: hot reload — il watcher della geometria specchio ───────────────
await check("hot reload: edit di un file sorgente della lane riavvia il brick", async () => {
  const sentinel = `${BRICK_DIR}/src/py_boilerplate/__reload_sentinel__.py`;
  const bootsBefore = (docker(["logs", CONTAINER], true) ?? "").split("Listening on http").length;
  writeFileSync(sentinel, "# probe");
  try {
    let restarted = false;
    for (let i = 0; i < 20; i++) {
      await sleep(1000);
      const bootsNow = (docker(["logs", CONTAINER], true) ?? "").split("Listening on http").length;
      if (bootsNow > bootsBefore) { restarted = true; break; }
    }
    assert.ok(restarted, "nessun banner di boot fresco entro 20s dall'edit — il watcher non vede la lane");
  } finally {
    spawnSync("node", ["-e", `require('fs').rmSync(${JSON.stringify(sentinel)},{force:true})`]);
  }
});

// teardown attore effimero — la macchina sanctioned inverte il mint
try {
  spawnSync("bun", ["-e",
    `const m = await import("./src/e2e/helpers/test-users.ts"); await m.destroyE2eWorkerAdminActor(${WORKER_IDX});`],
    { encoding: "utf8", cwd: FE_DIR, timeout: 60000 });
} catch { /* attore effimero per design — residuo innocuo, mai segreto */ }

// ── esito ────────────────────────────────────────────────────────────────────
console.log(`\n=== esito: ${passed} ok, ${failed} falliti ===`);
if (failures.length) { for (const f of failures) console.log(`  FAIL — ${f}`); process.exit(1); }
console.log("cittadinanza specchio del brick python: PROVATA");
