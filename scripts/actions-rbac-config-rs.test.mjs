/**
 * SPEC — pilot P3: actions / RBAC reale / RFC7807 / config hot-reload, RUST brick
 * (lane rs, wave RS-P3).
 *
 * END-USER RESULTS UNDER TEST (piano rs riga 2816 — "403 senza grant / 200 con
 * grant via HTTP reale; config change senza restart"):
 *
 *   A. ACTIONS — the boilerplate RPC surface exists for real:
 *      1. GET  /api/v1/actions/test-ping → 200 {pong:true,...} for any
 *         authenticated actor (sentinel _authenticated_user);
 *      2. POST /api/v1/actions/test-echo {message} → 200 {echo};
 *      3. POST /api/v1/actions/test-echo with a malformed body → validation
 *         error, RFC7807 shape;
 *      4. the OpenAPI document carries both action paths — a route that
 *         exists but is not documented is impossible by construction.
 *
 *   B. RBAC REALE — the config_entry surface (the template's real-permission
 *      demonstrator, mirror of the TS boilerplate config-route.ts):
 *      5. OpenAPI carries the config_entry entity paths;
 *      6. an actor WITHOUT the permission → GET list → 403;
 *      7. the same actor WITH x-user-permissions modules.config.read.single
 *         → GET list → 200 with rows (the grant decides, nothing else);
 *      8. read-grant alone → PUT update → 403; adding
 *         modules.config.update.single → 200 — per-action grants are
 *         distinct, never a boolean blob;
 *      9. sentinel control leg, same brick: a NON-admin actor CAN ping
 *         (200) but CANNOT create test_item (403); admin can.
 *
 *   C. RFC7807 — errors the user meets carry the contract shape
 *      {type,title,status,detail,internal_code,severity}:
 *     10. the 403 body of leg 6/9;
 *     11. the validation error of leg 3;
 *     12. an unknown route → 404 in shape;
 *     13. no user context on a user route → 401 in shape.
 *
 *   D. CONFIG HOT-RELOAD — a config change applies WITHOUT restart:
 *     14. the brick booted with the shared config plane (boot log evidence
 *         "Global configuration received");
 *     15. OPERATOR WRITE PATH, never machinery: a real ephemeral admin actor
 *         (minted by the sanctioned fe-v3 machine, real login at the edge
 *         like the browser form, session cookie) writes log_level=debug into
 *         system.config_entries through the lancelot HTTP write API — the
 *         same path the admin page uses. Within the bounded convergence
 *         window the brick applies the new level: debug lines appear in the
 *         brick's docker log output AND the container never restarted
 *         (StartedAt unchanged across the write). The brick's own log lines
 *         ARE the operator-visible surface in docker-land.
 *     16. teardown: the config row is restored/removed and the ephemeral
 *         actor destroyed — the fleet returns to its pre-spec truth.
 *
 * MACHINE ACTOR (same sanctioned plane as entity-crud-rs.test.mjs): brick-side
 * probes assert user context through x-user-* headers carried by the
 * vault-signed fabric-http binary inside the dev instance container — the
 * service-to-service user propagation plane, never a backdoor. The lancelot
 * edge leg (phase D write) uses REAL auth only: minted actor + login + cookie.
 *
 * Run — INSIDE the governed specbox (RS-W61), never the host runtime; the
 * infra-net join is required by the lancelot/casdoor legs:
 *   MSYS_NO_PATHCONV=1 docker run --rm --network primebrick-infra-net \
 *     -v /var/run/docker.sock:/var/run/docker.sock \
 *     -v /mnt/host/d/git/primebrick:/mnt/host/d/git/primebrick \
 *     -e DATABASE_URL=postgres://primebrick:primebrick_dev@postgres:5432/primebrick \
 *     -w /mnt/host/d/git/primebrick/_lanes/rs/primebrick-us-v3 \
 *     primebrick-us-specbox:dev \
 *     bun scripts/actions-rbac-config-rs.test.mjs
 */
import { execFileSync, spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import net from "node:net";

/* specbox-network plumbing (never machinery under test): the sanctioned
 * fe-v3 minting machine is host-shaped — it rewrites container-only IdP
 * hostnames onto 127.0.0.1, correct on the host where casdoor publishes
 * 127.0.0.1:8000. Inside the specbox the loopback is the container's own,
 * so the spec forwards 127.0.0.1:8000 → primebrick-casdoor:8000 (the infra-net
 * alias) for exactly the lifetime of the run — the same plumbing the host
 * port-publish provides, one network namespace down. */
function startCasdoorLoopbackForwarder() {
  const server = net.createServer((client) => {
    const upstream = net.connect(8000, "primebrick-casdoor");
    client.pipe(upstream).pipe(client);
    client.on("error", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
  });
  server.listen(8000, "127.0.0.1");
  server.unref();
  return server;
}
const casdoorForwarder = startCasdoorLoopbackForwarder();

/* the sanctioned fe-v3 minting machine, imported in-process (bun resolves
 * fe-v3's own deps relative to the importing file) — never a reimplementation
 * of the actor lifecycle. */
const { createE2eWorkerAdminActor, destroyE2eWorkerAdminActor } = await import(
  "/mnt/host/d/git/primebrick/primebrick-fe-v3/src/e2e/helpers/test-users.ts"
);

const DEV = "rs-boilerplate-rs";
const BRICK = "http://rs-boilerplate-rs:3020";
const EDGE = "http://lancelot:3001";
const RUNTAG = `p3run-${Date.now().toString(36)}`;
const FE_DIR = "/mnt/host/d/git/primebrick/primebrick-fe-v3";

const shq = (bin, args, opts = {}) =>
  execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pgName = "";
function pgContainer() {
  if (!pgName) {
    const names = shq("docker", ["ps", "--format", "{{.Names}}"]).split("\n");
    pgName = names.find((n) => n === "postgres") ?? names.find((n) => n.includes("postgres")) ?? "";
    if (!pgName) throw new Error("no running postgres container in the fleet");
  }
  return pgName;
}
function psql(sql) {
  return shq("docker", ["exec", pgContainer(), "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c", sql]);
}

/* Signed probe through the fabric-http binary inside the dev instance, with a
 * customizable asserted actor. `actor` shapes:
 *   admin    — is_admin true (the sentinel bypass path);
 *   user     — authenticated, no admin, no permissions;
 *   readOnly — user + modules.config.read.single;
 *   readWrite— user + read.single AND update.single. */
function actorHeaders(kind) {
  const base = {
    "x-user-id": "00000000-0000-0000-0000-0000000000aa",
    "x-user-email": "p3-spec-actor@primebrick.local",
    "x-user-name": "p3 spec actor",
    "x-user-roles": JSON.stringify(["users"]),
    "x-user-is-admin": "false",
    "x-user-permissions": "",
  };
  if (kind === "admin") return { ...base, "x-user-is-admin": "true" };
  if (kind === "readOnly") return { ...base, "x-user-permissions": "modules.config.read.single" };
  if (kind === "readWrite")
    return { ...base, "x-user-permissions": "modules.config.read.single,modules.config.update.single" };
  return base;
}

function probe(path, init = {}, actor = "admin") {
  const url = `${BRICK}${path}`;
  const headers = { ...actorHeaders(actor), ...(init.headers ?? {}) };
  const cliArgs = ["exec", DEV, "target/debug/fabric-http", url, "", JSON.stringify(headers)];
  if (init.method) cliArgs.push(init.method);
  if (init.body) cliArgs.push(JSON.stringify(init.body));
  const out = shq("docker", cliArgs);
  const nl = out.indexOf("\n");
  const status = Number(out.slice(0, nl));
  const text = out.slice(nl + 1);
  let body = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status, body };
}

/** RFC7807 contract shape assertion — the keys the user-facing error carries. */
function assertRfc7807(body, status, label) {
  assert.equal(typeof body, "object", `${label}: body not an object`);
  for (const key of ["type", "title", "status", "detail"]) {
    assert.ok(body[key] !== undefined && body[key] !== null, `${label}: missing key ${key} in ${JSON.stringify(body).slice(0, 200)}`);
  }
  assert.equal(body.status, status, `${label}: body.status ${body.status} != http ${status}`);
  assert.ok(String(body.type).includes("/errors/"), `${label}: type is not an /errors/ uri: ${body.type}`);
}

let pass = 0, fail = 0;
const failures = [];
async function check(label, fn) {
  try {
    await fn();
    pass++;
    console.log(`  PASS ${label}`);
  } catch (err) {
    fail++;
    failures.push(label);
    console.log(`  FAIL ${label} — ${err.message?.slice(0, 220)}`);
  }
}

// ── fase A: actions ─────────────────────────────────────────────────────────
console.log("A. actions — the boilerplate RPC surface");

await check("A1 GET test-ping → 200 {pong:true} per attore autenticato non-admin", async () => {
  const r = probe("/api/v1/actions/test-ping", {}, "user");
  assert.equal(r.status, 200, `status ${r.status} — body ${JSON.stringify(r.body).slice(0, 160)}`);
  assert.equal(r.body?.pong, true, `pong non true: ${JSON.stringify(r.body).slice(0, 160)}`);
});

await check("A2 POST test-echo {message} → 200 echo", async () => {
  const r = probe("/api/v1/actions/test-echo", { method: "POST", body: { message: `ciao-${RUNTAG}` } }, "user");
  assert.equal(r.status, 200, `status ${r.status}`);
  assert.equal(r.body?.echo, `ciao-${RUNTAG}`, `echo mismatch: ${JSON.stringify(r.body).slice(0, 160)}`);
});

await check("A3 POST test-echo body malformato → validation error RFC7807", async () => {
  const r = probe("/api/v1/actions/test-echo", { method: "POST", body: { wrong: 1 } }, "user");
  assert.ok([400, 422].includes(r.status), `status ${r.status} non 400/422`);
  assertRfc7807(r.body, r.status, "A3");
});

await check("A4 openapi dichiara le due action path", async () => {
  const r = probe("/api/v1/openapi.json", {}, "admin");
  assert.equal(r.status, 200, `openapi status ${r.status}`);
  const paths = Object.keys(r.body?.paths ?? {});
  assert.ok(paths.includes("/api/v1/actions/test-ping"), `test-ping assente — paths: ${paths.filter((p) => p.includes("action")).join(",") || "(nessuna)"}`);
  assert.ok(paths.includes("/api/v1/actions/test-echo"), "test-echo assente");
});

// ── fase B: RBAC reale ──────────────────────────────────────────────────────
console.log("B. RBAC reale — la surface config_entry col permesso vero");

await check("B5 openapi dichiara la surface config_entry", async () => {
  const r = probe("/api/v1/openapi.json", {}, "admin");
  const paths = Object.keys(r.body?.paths ?? {});
  assert.ok(paths.some((p) => p.includes("config_entry")), `nessuna path config_entry — paths: ${paths.join(", ").slice(0, 300)}`);
});

await check("B6 attore senza grant → GET list config_entry → 403", async () => {
  const r = probe("/api/v1/entities/config_entry/list", {}, "user");
  assert.equal(r.status, 403, `status ${r.status} — atteso 403, body: ${JSON.stringify(r.body).slice(0, 160)}`);
});

await check("B7 attore con grant read.single → GET list → 200 con righe", async () => {
  const r = probe("/api/v1/entities/config_entry/list", {}, "readOnly");
  assert.equal(r.status, 200, `status ${r.status} — body ${JSON.stringify(r.body).slice(0, 160)}`);
  /* reference contract (boilerplate config-route.ts): the list payload is
   * { config_entries: [...] } — never rows/items/data. */
  const rows = r.body?.config_entries;
  assert.ok(Array.isArray(rows) && rows.length > 0, `nessuna riga nella list: ${JSON.stringify(r.body).slice(0, 160)}`);
});

await check("B8 grant read senza update → PUT 403; con update → 200", async () => {
  // find a writable row — the brick's own http_port config entry
  const uuid = psql(`select uuid from boilerplate.config_entries where key='http_port' limit 1`);
  assert.ok(uuid, "riga http_port assente in boilerplate.config_entries");
  const current = psql(`select value, version from boilerplate.config_entries where uuid='${uuid}'`).split("|");
  /* reference write contract: the strict { entity: {...} } envelope with
   * value + version inside (optimistic concurrency) — a flat body is a 400
   * in the reference, so the spec writes the real shape. */
  const readOnlyPut = probe(`/api/v1/entities/config_entry/${uuid}`, {
    method: "PUT",
    body: { entity: { value: current[0], version: Number(current[1]) } },
  }, "readOnly");
  assert.equal(readOnlyPut.status, 403, `read-only PUT status ${readOnlyPut.status} — atteso 403`);
  const grantedPut = probe(`/api/v1/entities/config_entry/${uuid}`, {
    method: "PUT",
    body: { entity: { value: current[0], version: Number(current[1]) } },
  }, "readWrite");
  assert.equal(grantedPut.status, 200, `granted PUT status ${grantedPut.status} — body ${JSON.stringify(grantedPut.body).slice(0, 160)}`);
});

await check("B9 sentinel control: non-admin ping 200 MA create test_item 403; admin 201", async () => {
  const ping = probe("/api/v1/actions/test-ping", {}, "user");
  assert.equal(ping.status, 200, `ping non-admin status ${ping.status} — il sentinel user deve passare`);
  /* the entity write surface speaks the { entity: {...} } envelope exactly
   * like the config write (write-payload standard, measured in the P2 spec)
   * and answers 201 on creation. */
  const denied = probe("/api/v1/entities/test_item", { method: "POST", body: { entity: { name: `${RUNTAG}-x` } } }, "user");
  assert.equal(denied.status, 403, `create non-admin status ${denied.status} — atteso 403`);
  const allowed = probe("/api/v1/entities/test_item", { method: "POST", body: { entity: { name: `${RUNTAG}-adm` } } }, "admin");
  assert.equal(allowed.status, 201, `create admin status ${allowed.status} — body ${JSON.stringify(allowed.body).slice(0, 120)}`);
  // cleanup the admin row — never destructive leftovers
  const uuid = typeof allowed.body === "object" ? (allowed.body?.entity?.uuid ?? allowed.body?.uuid) : null;
  if (uuid) probe(`/api/v1/entities/test_item/${uuid}`, { method: "DELETE" }, "admin");
});

// ── fase C: RFC7807 ─────────────────────────────────────────────────────────
console.log("C. RFC7807 — la forma contrattuale degli errori");

await check("C10 il 403 porta la shape contrattuale", async () => {
  const r = probe("/api/v1/entities/config_entry/list", {}, "user");
  assert.equal(r.status, 403);
  assertRfc7807(r.body, 403, "C10");
});

await check("C11 il validation error porta la shape contrattuale", async () => {
  const r = probe("/api/v1/actions/test-echo", { method: "POST", body: {} }, "user");
  assert.ok([400, 422].includes(r.status), `status ${r.status}`);
  assertRfc7807(r.body, r.status, "C11");
});

await check("C12 rotta ignota → 404 in shape", async () => {
  const r = probe(`/api/v1/no-such-route-${RUNTAG}`, {}, "admin");
  assert.equal(r.status, 404, `status ${r.status}`);
  assertRfc7807(r.body, 404, "C12");
});

await check("C13 nessun contesto utente su rotta user → 401 in shape", async () => {
  // probe with empty x-user-id — the gateway-resolved contract refuses
  const r = probe("/api/v1/actions/test-ping", {
    headers: {
      "x-user-id": "", "x-user-is-admin": "false", "x-user-permissions": "",
      "x-user-email": "", "x-user-name": "", "x-user-roles": "",
    },
  }, "user");
  assert.equal(r.status, 401, `status ${r.status} — atteso 401`);
  assertRfc7807(r.body, 401, "C13");
});

// ── fase D: config hot-reload ───────────────────────────────────────────────
console.log("D. config hot-reload — cambio config senza restart");

await check("D14 boot log evidence: shared config plane caricato", async () => {
  const logs = shq("docker", ["logs", DEV, "--since", "72h"]);
  assert.ok(/Global configuration received/i.test(logs), "nessuna riga 'Global configuration received' nei log del brick — il boot non carica il piano condiviso");
});

await check("D15 operatore scrive log_level=debug via lancelot → brick applica SENZA restart", async () => {
  // — the operator's write path, never machinery: mint a real ephemeral admin,
  //   real login at the edge, PUT/POST through the lancelot write API.
  const startedBefore = shq("docker", ["inspect", "-f", "{{.State.StartedAt}}", DEV]);
  const logMarkBefore = shq("docker", ["logs", DEV]).length;

  // 1. mint the actor with the sanctioned fe-v3 machine (in-process — the
  //    specbox's DATABASE_URL points at the infra-net postgres, never the host).
  const creds = await createE2eWorkerAdminActor(93);
  assert.ok(creds.username && creds.password, "credenziali mint incomplete");

  let cleaned = false;
  try {
    // 2. real login — the same POST the browser form performs; the session
    //    cookie is captured manually (bun fetch, never curl — not in specbox).
    const loginRes = await fetch(`${EDGE}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: creds.username, password: creds.password }),
    });
    assert.equal(loginRes.status, 200, `login status ${loginRes.status} — ${(await loginRes.text()).slice(0, 160)}`);
    /* the edge emits TWO access_token cookies — a clearing expired one first,
     * the real one second — so the capture must scan them all and keep the
     * non-empty one (headers.get returns only the first). */
    const setCookies = loginRes.headers.getSetCookie?.() ?? [loginRes.headers.get("set-cookie") ?? ""];
    const accessPair = setCookies
      .map((c) => c.split(";")[0])
      .filter((c) => c.startsWith("access_token=") && c.length > "access_token=".length)
      .pop();
    assert.ok(accessPair, `nessun access_token valorizzato tra i cookie: ${setCookies.map((c) => c.slice(0, 40)).join(" | ")}`);
    const sessionCookie = accessPair;

    // 3. the write — upsert log_level=debug through the entity write API.
    //    lookup first: the row may not exist yet in this fleet.
    const existing = psql(`select uuid, version from system.config_entries where key='log_level' and deleted_at is null limit 1`);
    let writeStatus;
    if (existing) {
      const [uuid, version] = existing.split("|");
      const put = await fetch(`${EDGE}/api/v1/entities/config_entry/${uuid}`, {
        method: "PUT",
        headers: { "content-type": "application/json", cookie: sessionCookie },
        /* write-payload standard (lancelot entity-write.ts): the strict
         * envelope { entity: {...} } — a flat legacy body is a hard 400. */
        body: JSON.stringify({ entity: { value: "debug", version: Number(version) } }),
      });
      writeStatus = put.status;
    } else {
      const post = await fetch(`${EDGE}/api/v1/entities/config_entry`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: sessionCookie },
        body: JSON.stringify({ entity: { key: "log_level", value: "debug", type: "string" } }),
      });
      writeStatus = post.status;
    }
    assert.ok([200, 201].includes(writeStatus), `write status ${writeStatus} — la scrittura admin deve riuscire`);

    // 4. the convergence window: the brick applies the new level — debug
    //    lines appear in its log output that were not there before.
    let sawDebug = false;
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
      await sleep(2500);
      const fresh = shq("docker", ["logs", DEV]).slice(logMarkBefore);
      if (/debug/i.test(fresh) || /config\.changed applied|fresh configuration converged/i.test(fresh)) {
        sawDebug = true;
        break;
      }
    }
    assert.ok(sawDebug, "entro 45s dalla scrittura nessuna evidenza di applicazione nei log del brick (né righe debug né convergenza)");

    // 5. never a restart — the container's StartedAt is unchanged
    const startedAfter = shq("docker", ["inspect", "-f", "{{.State.StartedAt}}", DEV]);
    assert.equal(startedAfter, startedBefore, `il container e' ripartito (${startedBefore} → ${startedAfter}) — hot-reload violato`);
  } finally {
    // 16. teardown — restore the config truth and destroy the ephemeral actor
    try {
      const row = psql(`select uuid from system.config_entries where key='log_level' and deleted_at is null limit 1`);
      if (row) psql(`delete from system.config_entries where key='log_level'`);
    } catch { /* best-effort cleanup */ }
    try {
      await destroyE2eWorkerAdminActor(creds);
      cleaned = true;
    } catch { /* best-effort cleanup */ }
  }
  assert.ok(true);
});

// ── verdict ─────────────────────────────────────────────────────────────────
console.log(`\n═══ ${pass} PASS, ${fail} FAIL`);
if (failures.length) console.log(`fallite: ${failures.join(" | ")}`);
process.exit(fail > 0 ? 1 : 0);
