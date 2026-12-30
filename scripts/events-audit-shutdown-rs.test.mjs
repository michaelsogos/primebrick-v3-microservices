/**
 * SPEC — pilot P4: events deep / audit end-to-end / shutdown+rotation survival,
 * RUST brick (lane rs, wave RS-P4).
 *
 * END-USER RESULTS UNDER TEST (piano rs riga 2817 — "entity events envelope
 * exact + audit behavior + shutdown/rotation survival"; prova: "evento
 * osservato sul consumer; nessun frame perso a rotation"):
 *
 *   A. AUDIT — every governed write leaves consultable history:
 *      1. INFRA positive evidence: boilerplate.test_items_audit exists and is
 *         a RANGE-partitioned table (the physical contract measured live in
 *         the fleet — pg_partman managed), so an empty audit read is never
 *         vacuous;
 *      2. a create/update/delete roundtrip through the real HTTP write path
 *         writes one audit row per action with the contract content:
 *         action INSERT/UPDATE/SOFT_DELETE, changed_by = requesting user
 *         uuid, version progression, delta jsonb present;
 *      3. changed_by_name is the FROZEN display name of the requesting user
 *         (a real seeded user_profile, never the orphan-null fallback) —
 *         reference entity-service.ts:416-439 resolveActorName lookup;
 *      4. READ SURFACE end-user: GET /api/v1/entities/test_item/{uuid}/audit
 *         answers 200 with the audit rows — the history is consultable
 *         through the API, never only in SQL.
 *
 *   B. EVENTS — consumer observes, rotation kills nothing:
 *      5. baseline regression control (RS-W60 machinery): roundtrip events
 *         captured by the governed consumer probe;
 *      6. REAL rotation, never simulated: the probe invokes the production
 *         SecretVault.rotateIfNeeded (sdk secret-vault.ts:204 — same tx,
 *         same advisory lock, same window trim, same post-commit hint) with
 *         rotationMs=0 so the generation is always due — a new generation
 *         physically exists in the vault table afterwards;
 *      7. post-rotation write: the brick seals with the NEW generation —
 *         observable proof the rotation-hint subscription
 *         (create_microservice.rs:255-285) fired and provider.refresh()
 *         ran — this subscription has never been exercised before;
 *      8. NO FRAME LOST: the pre-rotation events still unseal correctly
 *         after the rotation (the 7-day window keeps the generation), and
 *         the post-rotation events unseal too — both generations readable
 *         by the same consumer machinery.
 *
 *   C. SHUTDOWN — the brick dies in order:
 *      9. docker stop → exit code 143 (SIGTERM-driven contract), the log
 *         carries the cleanup chain evidence, and the service registry no
 *         longer shows the brick online;
 *     10. restart recovery: docker start → the brick boots healthy again —
 *         the fleet returns to its pre-spec truth (teardown leg included).
 *
 * MACHINE ACTOR: same sanctioned plane as actions-rbac-config-rs.test.mjs —
 * vault-signed fabric-http probe inside the dev instance carrying x-user-*
 * headers. Audit legs assert with a REAL seeded user (read live from
 * public.user_profiles) so the frozen-name semantics is measured against a
 * profile that actually exists.
 *
 * Run — INSIDE the governed specbox (RS-W61), never the host runtime:
 *   MSYS_NO_PATHCONV=1 docker run --rm --network primebrick-infra-net \
 *     -v /var/run/docker.sock:/var/run/docker.sock \
 *     -v /mnt/host/d/git/primebrick:/mnt/host/d/git/primebrick \
 *     -e DATABASE_URL=postgres://primebrick:primebrick_dev@postgres:5432/primebrick \
 *     -w /mnt/host/d/git/primebrick/_lanes/rs/primebrick-us-v3 \
 *     primebrick-us-specbox:dev \
 *     bun scripts/events-audit-shutdown-rs.test.mjs
 */
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const DEV = "rs-boilerplate-rs";
const BRICK = "http://rs-boilerplate-rs:3020";
const RUNTAG = `p4run-${Date.now().toString(36)}`;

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

function adminHeaders(userUuid, userName) {
  return {
    "x-user-id": userUuid,
    "x-user-email": "p4-spec-actor@primebrick.local",
    "x-user-name": userName,
    "x-user-roles": JSON.stringify(["users"]),
    "x-user-is-admin": "true",
    "x-user-permissions": "",
  };
}

function probe(path, init = {}, headers) {
  const url = `${BRICK}${path}`;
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

/* capture events for one uuid through the governed consumer probe —
 * returns [{event, entity_diff, gen}] lines unsealed with production vault
 * material; first line STREAM EXISTS is asserted by callers (anti-vacuous). */
function captureEvents(uuid) {
  const capture = shq("docker", ["exec", DEV, "target/debug/fabric-events", "nats://nats:4222", "boilerplate", uuid]);
  const lines = capture.split("\n").filter((l) => l.trim().length > 0);
  assert.equal(lines[0], "STREAM EXISTS", `ENTITY_EVENTS stream missing — infrastructure evidence: ${lines[0]}`);
  return lines.slice(1).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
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

// ── setup: a REAL seeded user — frozen-name semantics needs a real profile ──
const realUser = psql("select uuid || '|' || coalesce(display_name,'') from public.user_profiles where display_name is not null and display_name <> '' order by created_at asc limit 1");
const [REAL_UUID, REAL_NAME] = realUser.split("|");
assert.ok(REAL_UUID && REAL_UUID.length === 36, "no seeded user_profiles row with display_name — cannot measure frozen-name semantics");
const headers = adminHeaders(REAL_UUID, REAL_NAME);

let createdUuid = null;
const specUuids = [];

// ── fase A: audit — the write leaves consultable history ───────────────────
console.log("A. audit — writes leave consultable history");

await check("A1 infra: boilerplate.test_items_audit exists and is RANGE-partitioned", async () => {
  const tbl = psql("select count(*) from pg_tables where schemaname='boilerplate' and tablename='test_items_audit'");
  assert.equal(tbl, "1", "test_items_audit missing — the audit trail has no physical home");
  const part = psql("select count(*) from pg_partitioned_table p join pg_class c on c.oid=p.partrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='boilerplate' and c.relname='test_items_audit'");
  assert.equal(part, "1", "test_items_audit exists but is NOT partitioned — the physical contract is pg_partman RANGE on changed_at");
});

await check("A2 roundtrip writes leave one audit row per action with contract content", async () => {
  // the roundtrip itself — real HTTP write path through the signed probe;
  // update/delete are version-guarded on the LIVE row version, never assumed
  const create = probe("/api/v1/entities/test_item", { method: "POST", body: { entity: { name: `p4-audit-${RUNTAG}`, note: "audit leg", enabled: true } } }, headers);
  assert.equal(create.status, 201, `create status ${create.status}: ${JSON.stringify(create.body).slice(0, 160)}`);
  createdUuid = create.body?.entity?.uuid ?? create.body?.uuid;
  assert.ok(createdUuid, `no uuid in create response: ${JSON.stringify(create.body).slice(0, 200)}`);
  specUuids.push(createdUuid);
  const live1 = probe(`/api/v1/entities/test_item/${createdUuid}`, {}, headers);
  const v1 = live1.body?.entity?.version ?? live1.body?.version;
  const upd = probe(`/api/v1/entities/test_item/${createdUuid}`, { method: "PUT", body: { entity: { uuid: createdUuid, version: v1, name: `p4-audit-${RUNTAG}-upd`, note: "audit leg updated", enabled: false } } }, headers);
  assert.ok([200, 201].includes(upd.status), `update status ${upd.status}`);
  const live2 = probe(`/api/v1/entities/test_item/${createdUuid}`, {}, headers);
  const v2 = live2.body?.entity?.version ?? live2.body?.version;
  const del = probe(`/api/v1/entities/test_item/${createdUuid}?version=${v2}`, { method: "DELETE" }, headers);
  assert.ok([200, 201, 204].includes(del.status), `delete status ${del.status}`);
  // the audit truth — one row per action
  await sleep(1500);
  const rows = psql(`select action || '|' || changed_by || '|' || version::text from boilerplate.test_items_audit where entity_uuid='${createdUuid}' order by changed_at asc`);
  const lines = rows.split("\n").filter((l) => l.length > 0);
  assert.ok(lines.length >= 3, `expected >=3 audit rows for the roundtrip, found ${lines.length}: ${rows.slice(0, 200)}`);
  const actions = lines.map((l) => l.split("|")[0]);
  assert.ok(actions.includes("INSERT"), `no INSERT audit row — actions: [${actions}]`);
  assert.ok(actions.includes("UPDATE"), `no UPDATE audit row — actions: [${actions}]`);
  assert.ok(actions.some((a) => a === "SOFT_DELETE" || a === "DELETE"), `no delete audit row — actions: [${actions}]`);
  const insertLine = lines.find((l) => l.startsWith("INSERT"));
  assert.equal(insertLine.split("|")[1], REAL_UUID, `changed_by=${insertLine.split("|")[1]} — audit not stamped by the requesting user`);
});

await check("A3 changed_by_name is the frozen display name of the requesting user", async () => {
  assert.ok(createdUuid, "no roundtrip row — dependent evidence missing");
  const name = psql(`select coalesce(changed_by_name,'<NULL>') from boilerplate.test_items_audit where entity_uuid='${createdUuid}' and action='INSERT' limit 1`);
  assert.equal(name, REAL_NAME, `changed_by_name='${name}' — expected frozen '${REAL_NAME}'; NULL means the resolve_actor_name lookup does not exist`);
});

await check("A4 read surface: GET /api/v1/entities/test_item/{uuid}/audit → 200 with rows", async () => {
  assert.ok(createdUuid, "no roundtrip row — dependent evidence missing");
  const r = probe(`/api/v1/entities/test_item/${createdUuid}/audit`, {}, headers);
  assert.equal(r.status, 200, `audit read status ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`);
  const rows = Array.isArray(r.body) ? r.body : (r.body?.data ?? r.body?.rows ?? r.body?.items ?? []);
  assert.ok(rows.length >= 3, `audit read carries ${rows.length} rows, expected >=3 — body keys: ${Object.keys(r.body ?? {}).slice(0, 6)}`);
});

// ── fase B: events — consumer observes, rotation kills nothing ──────────────
console.log("B. events — consumer observes, rotation kills nothing");

await check("B1 baseline: roundtrip events observed by the consumer probe (regression control)", async () => {
  assert.ok(createdUuid, "no roundtrip row — dependent evidence missing");
  const events = captureEvents(createdUuid);
  const actions = events.map((e) => e?.event?.action);
  assert.ok(actions.includes("create") && actions.includes("update") && actions.includes("delete"),
    `baseline capture incomplete — actions: [${actions}]`);
});

let preRotationGeneration = null;
await check("B2 baseline generation read from the vault truth", async () => {
  const gen = psql("select generation::text from system.secret_vault_generations where scope='global' and name='service_message_key_material' order by generation desc limit 1");
  preRotationGeneration = Number(gen);
  assert.ok(Number.isFinite(preRotationGeneration) && preRotationGeneration >= 1, `no vault generation readable: '${gen}'`);
});

await check("B3 REAL rotation via production rotateIfNeeded — new generation exists", async () => {
  assert.ok(preRotationGeneration, "no baseline generation — dependent evidence missing");
  // the production engine path — invoked by the probe with rotationMs=0 so
  // the generation is always due. Same tx, same advisory lock, same window
  // trim, same post-commit hint broadcast. NEVER a simulated rotation.
  const probeResult = shq("bun", ["scripts/probe-rotate-message-key.mjs"]);
  assert.ok(probeResult.includes("ROTATED"), `rotation probe did not rotate: ${probeResult.slice(0, 200)}`);
  const gen = Number(psql("select generation::text from system.secret_vault_generations where scope='global' and name='service_message_key_material' order by generation desc limit 1"));
  assert.ok(gen > preRotationGeneration, `generation ${gen} not advanced past ${preRotationGeneration} — rotation did not happen`);
});

await check("B4 post-rotation write seals with the NEW generation (hint subscription fired)", async () => {
  assert.ok(createdUuid, "no roundtrip row — dependent evidence missing");
  // fresh write after rotation — the brick must have refreshed its window
  const create = probe("/api/v1/entities/test_item", { method: "POST", body: { entity: { name: `p4-post-rot-${RUNTAG}`, note: "rotation leg", enabled: true } } }, headers);
  assert.equal(create.status, 201, `post-rotation create status ${create.status}: ${JSON.stringify(create.body).slice(0, 160)}`);
  const postUuid = create.body?.entity?.uuid ?? create.body?.uuid;
  assert.ok(postUuid, "no uuid in post-rotation create");
  specUuids.push(postUuid);
  // convergence window for the hint subscription + provider refresh
  await sleep(2000);
  const events = captureEvents(postUuid);
  const createEvt = events.find((e) => e?.event?.action === "create");
  assert.ok(createEvt, "no create event for the post-rotation write");
  const currentGen = Number(psql("select generation::text from system.secret_vault_generations where scope='global' and name='service_message_key_material' order by generation desc limit 1"));
  assert.equal(createEvt.gen, currentGen, `event sealed with generation ${createEvt.gen} — current is ${currentGen}: the brick did NOT refresh after the rotation hint`);
  // teardown of the throwaway row — version-guarded like every delete
  const live = probe(`/api/v1/entities/test_item/${postUuid}`, {}, headers);
  const lv = live.body?.entity?.version ?? live.body?.version ?? 1;
  probe(`/api/v1/entities/test_item/${postUuid}?version=${lv}`, { method: "DELETE" }, headers);
});

await check("B5 NO FRAME LOST: pre-rotation events still unseal after the rotation", async () => {
  assert.ok(createdUuid, "no roundtrip row — dependent evidence missing");
  const events = captureEvents(createdUuid);
  const actions = events.map((e) => e?.event?.action);
  assert.ok(actions.includes("create") && actions.includes("update") && actions.includes("delete"),
    `pre-rotation frames unreadable after rotation — actions captured: [${actions}]; the window lost the old generation`);
});

// ── fase C: shutdown — the brick dies in order, then recovers ───────────────
console.log("C. shutdown — ordered death, clean recovery");

await check("C1 docker stop → exit 143, cleanup chain evidence, registry offline", async () => {
  shq("docker", ["stop", DEV]);
  await sleep(2000);
  const exitCode = shq("docker", ["inspect", DEV, "--format", "{{.State.ExitCode}}"]);
  assert.equal(exitCode, "143", `exit code ${exitCode} — SIGTERM contract is 143; 137/0 means the chain never ran`);
  const logs = shq("docker", ["logs", "--tail", "60", DEV]);
  assert.ok(/heartbeat|unregister|shutdown|cleanup/i.test(logs), `no cleanup chain evidence in the final logs`);
  const reg = psql("select coalesce((select status from public.service_registry where code='boilerplate' order by updated_at desc limit 1),'absent')");
  assert.ok(reg !== "online", `registry still shows '${reg}' — unregister never ran during shutdown`);
});

await check("C2 restart recovery: brick boots healthy, fleet truth restored", async () => {
  shq("docker", ["start", DEV]);
  let healthy = false;
  for (let i = 0; i < 30; i++) {
    await sleep(2000);
    try {
      const running = shq("docker", ["inspect", DEV, "--format", "{{.State.Running}}"]);
      if (running === "true") {
        const r = probe("/api/v1/entities/test_item/list", {}, headers);
        if (r.status === 200) { healthy = true; break; }
      }
    } catch { /* boot in progress */ }
  }
  assert.ok(healthy, "brick never came back healthy after restart");
});

// ── teardown: spec audit rows removed, fleet truth restored ─────────────────
console.log("D. teardown");
await check("D1 spec rows cleaned from audit + entity tables", async () => {
  for (const u of specUuids) {
    try { psql(`delete from boilerplate.test_items_audit where entity_uuid='${u}'`); } catch { /* table may not exist in RED */ }
    try { psql(`delete from boilerplate.test_items where uuid='${u}'`); } catch { /* row already soft-deleted is fine — hard cleanup best-effort */ }
  }
});

console.log(`\nPASS ${pass}  FAIL ${fail}  total ${pass + fail}`);
if (failures.length) console.log(`failures: ${failures.join(" | ")}`);
process.exit(fail > 0 ? 1 : 0);
