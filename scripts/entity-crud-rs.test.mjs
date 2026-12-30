/**
 * SPEC — entity CRUD citizenship, RUST brick (lane rs, wave RS-W45/P2).
 *
 * END-USER RESULT UNDER TEST: the rust brick declares `test_item` and becomes
 * a CRUD citizen — exactly the boilerplate contract every clone inherits:
 *   1. the physical table exists in PostgreSQL with the canonical shape
 *      (uuid v7 key, audit group, soft delete, domain columns);
 *   2. the migration ledger records the patch as applied;
 *   3. the OpenAPI document the brick serves carries the entity paths —
 *      a route that exists but is not documented is impossible by construction;
 *   4. GET /api/v1/entities/test_item/meta serves the MERGED meta — authored
 *      fragment + class facts derived, never hand-written twice;
 *   5. the public CRUD surface round-trips: create → list → read → update →
 *      soft-delete → gone;
 *   6. the write truth lands in real PostgreSQL — audit columns stamped,
 *      deleted_at populated after delete;
 *   7. service_registry.endpoints.nav carries the derived test_items leaves —
 *      the browser page exists by construction, never hand-registered;
 *   8. the list is not born empty — seed or roundtrip rows visible.
 *
 * MACHINE ACTOR (measured design, ledger RS-W45): entity routes require a
 * USER context — a bare internal signature passes provenance but receives
 * 401 AUTH_USER_CONTEXT_MISSING (measured against the live python brick).
 * The gateway-resolved contract (sdk auth/verify.ts) deserializes the
 * pre-resolved user from x-user-* headers, anti-spoofed by the
 * proof-of-possession signature — so the probe is the rust fabric-http bin
 * (vault-signed) PLUS the asserted user headers of an admin-shaped actor.
 * This is the sanctioned service-to-service user propagation plane, never
 * a test backdoor: unsigned callers cannot assert anything.
 *
 * Probe vehicles (same doctrine as the pin spec): HTTP probes execute the
 * fabric-http binary INSIDE the dev instance container — no random
 * containers, no host dependencies; PG truths via docker exec postgres.
 * Rows created by the roundtrip are soft-deleted by the test itself and
 * use a unique run-tag — never destructive, never colliding.
 *
 * Run — INSIDE the governed specbox, never the host node runtime
 * (DECISIONS.md 2026-12-21: development executes inside docker; RS-W61):
 *   MSYS_NO_PATHCONV=1 docker run --rm  *     -v /var/run/docker.sock:/var/run/docker.sock  *     -v /mnt/host/d/git/primebrick:/mnt/host/d/git/primebrick  *     -w /mnt/host/d/git/primebrick/_lanes/rs/primebrick-us-v3  *     primebrick-us-specbox:dev  *     bun scripts/entity-crud-rs.test.mjs
 * (infra + rs-boilerplate-rs up; the box image builds once from
 * scripts/specbox/Dockerfile — build/run contract in its header)
 */
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const DEV = "rs-boilerplate-rs";
const BRICK = "http://rs-boilerplate-rs:3020";
const RUNTAG = `specrun-${Date.now().toString(36)}`;

const shq = (bin, args) => execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function psql(sql) {
  return shq("docker", ["exec", pgContainer(), "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c", sql]);
}

/** The postgres container name is fleet-volatile (measured 2026-12-28:
 *  `primebrick-postgres-18` retired, `postgres` serving) — resolve the live
 *  one by name match, never hardcode. */
let pgName = "";
function pgContainer() {
  if (!pgName) {
    const names = shq("docker", ["ps", "--format", "{{.Names}}"]).split("\n");
    pgName = names.find((n) => n === "postgres") ?? names.find((n) => n.includes("postgres")) ?? "";
    if (!pgName) throw new Error("no running postgres container in the fleet");
  }
  return pgName;
}

/**
 * Signed probe through the rust fabric-http binary inside the dev instance.
 * The actor asserts an admin-shaped user context through the x-user-*
 * headers — the gateway-resolved contract plane. `args` mirror the bin CLI:
 * <url> [pin] [headers-json].
 */
function probe(path, init = {}) {
  const url = `${BRICK}${path}`;
  // admin-shaped actor per the auth_gateway contract (auth_gateway.rs:93-160):
  // RBAC evaluates the user object's is_admin boolean — never a roles claim —
  // and booleans ride the wire as the exact strings "true"/"false".
  const headers = {
    "x-user-id": "00000000-0000-0000-0000-000000000001",
    "x-user-email": "spec-actor@primebrick.local",
    "x-user-name": "spec actor",
    "x-user-roles": JSON.stringify(["admin"]),
    "x-user-is-admin": "true",
    ...(init.headers ?? {}),
  };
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

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push(["PASS", name]);
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push(["FAIL", name, err.message]);
    console.log(`FAIL  ${name} — ${String(err.message).split("\n")[0]}`);
  }
}

async function main() {
  console.log("=== entity CRUD citizenship spec — rust brick (RS-W45/P2) ===");

  const devUp = shq("docker", ["ps", "--filter", `name=^${DEV}$`, "--format", "{{.Names}}"]);
  assert.equal(devUp, DEV, `${DEV} must be running — the lane dev instance`);

  // ── 1. the physical table exists with the canonical shape ─────────────
  await check("1. pg-table-exists: boilerplate.test_items materialized with canonical columns", async () => {
    const cols = psql("select column_name from information_schema.columns where table_schema='boilerplate' and table_name='test_items' order by ordinal_position");
    assert.ok(cols.length > 0, "table boilerplate.test_items missing — migration never ran");
    for (const required of ["created_at", "created_by", "updated_at", "updated_by", "version", "deleted_at", "deleted_by", "uuid", "name", "note", "enabled"]) {
      assert.ok(cols.split("\n").includes(required), `missing canonical column ${required}`);
    }
  });

  // ── 2. migration ledger records the patch ─────────────────────────────
  // the ledger truth (measured live 2026-12-28): table primebrick_database_patches,
  // column patch_name — migration_ledger/description never existed in this schema.
  await check("2. migration-ledger-clean: the test_items patch is applied in the ledger", async () => {
    const out = psql("select count(*) from boilerplate.primebrick_database_patches where patch_name ilike '%test_item%'");
    assert.ok(Number(out) > 0, "no test_items patch recorded in the migration ledger");
  });

  // ── 3. openapi carries the entity paths ───────────────────────────────
  // canonical contract (entity-crud-pipeline.mdx:17 + entity_router.rs:1281-1692):
  // bare collection carries create (POST), /list is GET, /{uuid} carries
  // read/update/delete — /create /update /delete suffixed paths never existed.
  await check("3. openapi-carries-entity: /entities/test_item paths documented in the served spec", async () => {
    const res = probe("/api/v1/openapi.json");
    assert.equal(res.status, 200, `openapi status ${res.status}`);
    const paths = Object.keys(res.body?.paths ?? {});
    for (const required of ["/api/v1/entities/test_item/list", "/api/v1/entities/test_item/{uuid}"]) {
      assert.ok(paths.includes(required), `openapi missing ${required} — has ${paths.filter((p) => p.includes("test_item")).join(",") || "no test_item paths"}`);
    }
    assert.ok(paths.some((p) => p.replace(/\/$/, "").endsWith("entities/test_item")), "openapi missing the bare collection path (create)");
  });

  // ── 4. meta served merged ─────────────────────────────────────────────
  await check("4. meta-served-merged: authored fragment + derived class facts", async () => {
    const res = probe("/api/v1/entities/test_item/meta");
    assert.equal(res.status, 200, `meta status ${res.status} — ${JSON.stringify(res.body).slice(0, 120)}`);
    assert.equal(res.body?.entity ?? res.body?.meta?.entity, "test_item", "meta entity key");
    const meta = res.body?.meta ?? res.body;
    assert.equal(meta.uid, "uuid", "uid must be uuid");
    assert.equal(meta.display_field, "name", "display_field must be name");
    const keys = (meta.columns ?? []).map((c) => c.key);
    for (const derived of ["created_at", "updated_at", "version"]) {
      assert.ok(keys.includes(derived), `merged meta missing derived audit column ${derived}`);
    }
  });

  // ── 5. CRUD roundtrip on the public surface ───────────────────────────
  // canonical contract: create POST bare (201), list GET, read GET /:uuid,
  // update PUT /:uuid, delete DELETE /:uuid?version=N (query-guarded).
  let createdUuid = "";
  await check("5. crud-roundtrip: create → list → read → update → soft-delete → gone", async () => {
    const name = `${RUNTAG}-item`;
    const create = probe("/api/v1/entities/test_item", {
      method: "POST",
      body: { entity: { name, note: "spec row", enabled: true } },
    });
    assert.equal(create.status, 201, `create status ${create.status} — ${JSON.stringify(create.body).slice(0, 150)}`);
    createdUuid = create.body?.entity?.uuid ?? create.body?.uuid ?? "";
    assert.ok(createdUuid, `create returned no uuid — ${JSON.stringify(create.body).slice(0, 120)}`);

    const list = probe("/api/v1/entities/test_item/list");
    assert.equal(list.status, 200, `list status ${list.status} — ${JSON.stringify(list.body).slice(0, 150)}`);
    const rows = list.body?.rows ?? list.body?.items ?? [];
    assert.ok(rows.some((r) => r.uuid === createdUuid), "created row absent from list");

    const read = probe(`/api/v1/entities/test_item/${createdUuid}`);
    assert.equal(read.status, 200, `read status ${read.status}`);
    assert.equal(read.body?.entity?.name ?? read.body?.name, name, "read name mismatch");
    const liveVersion = read.body?.entity?.version ?? read.body?.version;

    const update = probe(`/api/v1/entities/test_item/${createdUuid}`, {
      method: "PUT",
      body: { entity: { uuid: createdUuid, name, note: "spec row updated", enabled: false, version: liveVersion } },
    });
    assert.ok([200, 201].includes(update.status), `update status ${update.status} — ${JSON.stringify(update.body).slice(0, 150)}`);

    // delete is version-guarded on the CURRENT row version — re-read after
    // the update bumped it, never assume the increment.
    const current = probe(`/api/v1/entities/test_item/${createdUuid}`);
    const version = current.body?.entity?.version ?? current.body?.version;
    assert.ok(version != null, `no version readable for the delete guard — ${JSON.stringify(current.body).slice(0, 120)}`);
    const del = probe(`/api/v1/entities/test_item/${createdUuid}?version=${version}`, { method: "DELETE" });
    assert.ok([200, 201, 204].includes(del.status), `delete status ${del.status} — ${JSON.stringify(del.body).slice(0, 150)}`);

    const gone = probe(`/api/v1/entities/test_item/${createdUuid}`);
    assert.ok([404, 410].includes(gone.status) || (gone.status === 200 && gone.body?.entity?.deleted_at), `row still live after delete — status ${gone.status}`);
  });

  // ── 6. write truth in real PG ─────────────────────────────────────────
  await check("6. write-truth-in-pg: audit columns stamped, deleted_at populated", async () => {
    assert.ok(createdUuid, "no created row from case 5 — dependent evidence missing");
    const row = psql(`select created_by || '|' || version || '|' || coalesce(deleted_at::text,'null') from boilerplate.test_items where uuid='${createdUuid}'`);
    assert.ok(row.length > 0, "row absent in PG");
    const [created_by, version, deleted_at] = row.split("|");
    assert.ok(created_by.length > 0, "created_by empty — audit stamping broken");
    assert.ok(Number(version) >= 1, `version ${version} wrong`);
    assert.notEqual(deleted_at, "null", "deleted_at never populated — delete is not soft");
  });

  // ── 6b. actor-per-request — RS-W59 ────────────────────────────────────
  // END-USER RESULT: the audit stamps name the HUMAN who wrote, never the
  // service identity. The probe asserts user uuid 00000000-0000-0000-0000-
  // 000000000001 through the sanctioned x-user plane — so created_by /
  // updated_by / deleted_by on the roundtrip row must carry exactly that
  // uuid. Reference semantics (primebrick-v3-sdk/src/auth/session-context.ts):
  // the router mirrors the resolved user into per-request context, the dal
  // read it ambiently through a per-call supplier — never baked at service
  // construction. Today the brick stamps system:boilerplate — the honest
  // constant declared in entities.rs — and this case is RED by construction.
  await check("6b. actor-per-request: write stamps carry the requesting user uuid, never the service identity", async () => {
    assert.ok(createdUuid, "no created row from case 5 — dependent evidence missing");
    const row = psql("select created_by || '|' || updated_by || '|' || coalesce(deleted_by,'null') from boilerplate.test_items where uuid='" + createdUuid + "'");
    const [created_by, updated_by, deleted_by] = row.split("|");
    const PROBE_USER = "00000000-0000-0000-0000-000000000001";
    assert.equal(created_by, PROBE_USER, `created_by=${created_by} — write stamped by service identity, not the requesting user`);
    assert.equal(updated_by, PROBE_USER, `updated_by=${updated_by} — update stamp carries the service identity`);
    assert.equal(deleted_by, PROBE_USER, `deleted_by=${deleted_by} — delete stamp carries the service identity`);
  });

  // ── 6c. entity-events — RS-W60 ─────────────────────────────────────
  // END-USER RESULT: every write on the brick publishes a sealed domain
  // event on the ENTITY_EVENTS stream — the machinery every trigger and
  // automation listens to. Reference semantics (primebrick-dal-v3
  // repository.ts:562-576 + entity-service.ts:201-211): emission is
  // construction-integrated in the governed write path, emitted_by carries
  // the per-request actor, envelopes are fabric-sealed. The probe is the
  // governed fabric-events binary (same vault key material the brick uses):
  // it declares STREAM EXISTS first — positive infrastructure evidence, so
  // an empty capture is never vacuous. Today the brick is mute: emission
  // does not exist, this case is RED by construction.
  await check("6c. entity-events: write publishes sealed domain events stamped by the requesting user", async () => {
    assert.ok(createdUuid, "no created row from case 5 — dependent evidence missing");
    const PROBE_USER = "00000000-0000-0000-0000-000000000001";
    const run = () => shq("docker", ["exec", DEV, "target/debug/fabric-events", "nats://nats:4222", "boilerplate", createdUuid]);
    let capture = "";
    let events = [];
    for (let attempt = 0; attempt < 8; attempt++) {
      capture = run();
      const probeLines = capture.split("\n").filter((l) => l.trim().length > 0);
      events = probeLines.slice(1).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      if (events.length >= 3) break;
      await sleep(1000);
    }
    const lines = capture.split("\n").filter((l) => l.trim().length > 0);
    assert.equal(lines[0], "STREAM EXISTS", `the ENTITY_EVENTS stream itself is missing — infrastructure evidence: ${lines[0]}`);
    const actions = events.map((e) => e?.event?.action).sort();
    assert.ok(actions.includes("create"), `no create event for the roundtrip row — actions captured: [${actions}]; the brick is mute`);
    assert.ok(actions.includes("update"), `no update event — actions: [${actions}]`);
    assert.ok(actions.includes("delete"), `no delete event — actions: [${actions}]`);
    const createEvt = events.find((e) => e?.event?.action === "create");
    assert.equal(createEvt.event.schema, 3, `envelope schema ${createEvt.event.schema} — contract is 3`);
    assert.equal(createEvt.event.entity, "test_item", `event.entity=${createEvt.event.entity}`);
    assert.equal(createEvt.event.uuid, createdUuid, "event.uuid does not name the written row");
    assert.equal(createEvt.event.emitted_by, PROBE_USER, `emitted_by=${createEvt.event.emitted_by} — the event does not carry the requesting user`);
    assert.ok(createEvt.entity_diff?.after?.name, "entity_diff.after does not carry the written row truth");
  });

  // ── 7. nav in registry ────────────────────────────────────────────────
  await check("7. nav-in-registry: derived test_items leaves under /system/boilerplate", async () => {
    const out = psql("select endpoints::text from public.service_registry where code='boilerplate' and status='online' order by updated_at desc limit 1");
    assert.ok(out.includes("nav"), "endpoints carries no nav key — registration never merged the declaration");
    assert.ok(out.includes("test_item"), `nav carries no test_item leaf — ${out.slice(0, 200)}`);
    assert.ok(out.includes("/system/boilerplate"), `nav prefix wrong — ${out.slice(0, 200)}`);
  });

  // ── 8. the list is not born empty ─────────────────────────────────────
  await check("8. list-not-empty: rows visible after boot (seed or roundtrip truth)", async () => {
    const count = psql("select count(*) from boilerplate.test_items");
    assert.ok(Number(count) >= 1, "test_items physically empty — the browser page would be born dead");
  });

  // ── 9. check-exists unique probe (RS-W50) ─────────────────────────────
  // canonical contract (primebrick-v3-sdk/src/http/check-exists.ts — the doc
  // mdx is silent, the reference implementation IS the contract): derived
  // route GET check-exists answering {available} INVERTED (available = not
  // exists); member filters exact-match only, the equality field set must
  // match one unique group exactly, the sole extra filter allowed is the
  // uid `!=` self-exclusion of update surfaces. End-user meaning: the create
  // form's uniqueness precheck works — measured RED in the browser RS-W49
  // (T3-NET 400: the unregistered route fell into the /:uuid capture and
  // "check-exists" failed uuid validation).
  await check("9. check-exists: availability probe serves the inverted contract, validation fail-closed", async () => {
    const qs = (filters) =>
      filters
        .map((f, i) => {
          const enc = (s) => encodeURIComponent(s);
          return `filters%5B${i}%5D%5Bfield%5D=${enc(f.field)}&filters%5B${i}%5D%5Bop%5D=${enc(f.op)}&filters%5B${i}%5D%5Bvalue%5D=${enc(String(f.value))}`;
        })
        .join("&");

    // REFERENCE-LEVEL DRIFT (measured RS-W50, written to the coordination
    // channel): the typescript entityCrudSpec NEVER emits check-exists in the
    // served openapi (primebrick-v3-sdk/src/http/openapi.ts:165-261 — the ops
    // vocabulary carries no check_exists entry) — the reference itself violates
    // the anti-drift doctrine for this one derived route. The rust lane mirrors
    // the reference byte-exact, drift included; the contract under test here is
    // BEHAVIORAL (the probe serves), never the documentation gap. When the
    // platform fixes the reference emission, every lane follows.

    // a live row to probe against — created and soft-deleted inside this check.
    const probeName = `${RUNTAG}-probe`;
    const create = probe("/api/v1/entities/test_item", {
      method: "POST",
      body: { entity: { name: probeName, note: "check-exists probe row", enabled: true } },
    });
    assert.equal(create.status, 201, `probe-row create status ${create.status}`);
    const probeUuid = create.body?.entity?.uuid ?? create.body?.uuid ?? "";
    assert.ok(probeUuid, "probe row carries no uuid");

    // absent name → available true (the inverted contract).
    const absent = probe(`/api/v1/entities/test_item/check-exists?${qs([{ field: "name", op: "=", value: `${RUNTAG}-never-existed` }])}`);
    assert.equal(absent.status, 200, `absent-name probe status ${absent.status} — ${JSON.stringify(absent.body).slice(0, 150)}`);
    assert.equal(absent.body?.available, true, "absent name must be available");

    // existing name → available false.
    const taken = probe(`/api/v1/entities/test_item/check-exists?${qs([{ field: "name", op: "=", value: probeName }])}`);
    assert.equal(taken.status, 200, `taken-name probe status ${taken.status}`);
    assert.equal(taken.body?.available, false, "taken name must be unavailable");

    // update self-exclusion: same name + uid != own uuid → available true
    // (the row itself never counts against its own edit surface).
    const selfExcl = probe(
      `/api/v1/entities/test_item/check-exists?${qs([
        { field: "name", op: "=", value: probeName },
        { field: "uuid", op: "!=", value: probeUuid },
      ])}`,
    );
    assert.equal(selfExcl.status, 200, `self-exclusion probe status ${selfExcl.status} — ${JSON.stringify(selfExcl.body).slice(0, 150)}`);
    assert.equal(selfExcl.body?.available, true, "self-excluded probe must be available");

    // fail-closed validation: member filter with op != is a 400.
    const badOp = probe(`/api/v1/entities/test_item/check-exists?${qs([{ field: "name", op: "!=", value: probeName }])}`);
    assert.equal(badOp.status, 400, `member op != must be 400 — got ${badOp.status}`);

    // fail-closed validation: a field set matching no unique group is a 400
    // (note carries no uniques).
    const badSet = probe(`/api/v1/entities/test_item/check-exists?${qs([{ field: "note", op: "=", value: "x" }])}`);
    assert.equal(badSet.status, 400, `non-group field set must be 400 — got ${badSet.status}`);

    // cleanup — the probe row soft-deletes itself.
    const current = probe(`/api/v1/entities/test_item/${probeUuid}`);
    const version = current.body?.entity?.version ?? current.body?.version;
    const del = probe(`/api/v1/entities/test_item/${probeUuid}?version=${version}`, { method: "DELETE" });
    assert.ok([200, 201, 204].includes(del.status), `probe-row cleanup delete status ${del.status}`);
  });


  // ── 10/11/12. dal-error channel end-to-end (RS-W58) ───────────────────
  // reference contract (sdk errors/dal-error-mapper.ts:137-161 — read this
  // session): unique conflicts raise ERR04/ERR05 through pg_raise with a
  // jsonb detail (entity/table/uuid/constraint/keys); the server boundary
  // runs the mapper FIRST and serves 409 + typed RFC 7807 body carrying the
  // detail payload in extra — NEVER a 500. End-user meaning: the create
  // form shows the precise conflict (which record, which keys), exactly
  // like a typescript brick does.
  await check("10. duplicate-create-409: unique conflict serves typed 409 with detail extras, never 500", async () => {
    const name = `${RUNTAG}-dup`;
    const first = probe("/api/v1/entities/test_item", {
      method: "POST",
      body: { entity: { name, note: "dup probe", enabled: true } },
    });
    assert.equal(first.status, 201, `first create status ${first.status} — spec precondition broken`);
    const firstUuid = first.body?.entity?.uuid ?? first.body?.uuid;

    const dup = probe("/api/v1/entities/test_item", {
      method: "POST",
      body: { entity: { name, note: "dup probe second", enabled: true } },
    });
    assert.equal(dup.status, 409, `duplicate create must be 409 — got ${dup.status}: ${JSON.stringify(dup.body).slice(0, 200)}`);
    assert.equal(dup.body?.internal_code, "ERR04", `internal_code must be ERR04 — got ${dup.body?.internal_code}`);
    assert.equal(dup.body?.title, "Record already exists", `title mismatch — got ${dup.body?.title}`);
    assert.ok(String(dup.body?.detail ?? "").includes("unique constraint violation"), `detail must carry the raise message — got ${JSON.stringify(dup.body?.detail).slice(0, 120)}`);
    assert.ok(dup.body?.extra?.constraint, `extra.constraint missing — the detail jsonb never arrived: ${JSON.stringify(dup.body?.extra).slice(0, 150)}`);
    assert.ok(dup.body?.extra?.keys && typeof dup.body.extra.keys === "object", `extra.keys missing/object — ${JSON.stringify(dup.body?.extra).slice(0, 150)}`);
    assert.equal(dup.body?.extra?.entity, "TestItemEntity", `extra.entity must carry the entity class name byte-canonical (repository.ts:2368 escapeLiteral(meta.entityClassName)) — got ${JSON.stringify(dup.body?.extra?.entity)}`);

    // cleanup the first row — the second never existed.
    const current = probe(`/api/v1/entities/test_item/${firstUuid}`);
    const version = current.body?.entity?.version ?? current.body?.version;
    const del = probe(`/api/v1/entities/test_item/${firstUuid}?version=${version}`, { method: "DELETE" });
    assert.ok([200, 201, 204].includes(del.status), `dup-probe cleanup delete status ${del.status}`);
  });

  await check("11. duplicate-deleted-err05: conflict on a soft-deleted row carries the restore hint", async () => {
    const name = `${RUNTAG}-dupdel`;
    const first = probe("/api/v1/entities/test_item", {
      method: "POST",
      body: { entity: { name, note: "dupdel probe", enabled: true } },
    });
    assert.equal(first.status, 201, `first create status ${first.status}`);
    const firstUuid = first.body?.entity?.uuid ?? first.body?.uuid;

    const cur = probe(`/api/v1/entities/test_item/${firstUuid}`);
    const version = cur.body?.entity?.version ?? cur.body?.version;
    const del = probe(`/api/v1/entities/test_item/${firstUuid}?version=${version}`, { method: "DELETE" });
    assert.ok([200, 201, 204].includes(del.status), `delete status ${del.status} — spec precondition broken`);

    const dup = probe("/api/v1/entities/test_item", {
      method: "POST",
      body: { entity: { name, note: "dupdel re-create", enabled: true } },
    });
    assert.equal(dup.status, 409, `deleted-conflict create must be 409 — got ${dup.status}: ${JSON.stringify(dup.body).slice(0, 200)}`);
    assert.equal(dup.body?.internal_code, "ERR05", `internal_code must be ERR05 — got ${dup.body?.internal_code}`);
    assert.equal(dup.body?.title, "Record already exists (deleted)", `title mismatch — got ${dup.body?.title}`);
    assert.equal(dup.body?.extra?.deleted, true, `extra.deleted must be true — ${JSON.stringify(dup.body?.extra).slice(0, 150)}`);
    assert.equal(dup.body?.extra?.uuid, firstUuid, `extra.uuid must identify the deleted row — got ${dup.body?.extra?.uuid} vs ${firstUuid}`);
  });

  await check("12. detail-lossless-proof: keys payload names the conflicting unique fields", async () => {
    const name = `${RUNTAG}-keys`;
    const first = probe("/api/v1/entities/test_item", {
      method: "POST",
      body: { entity: { name, note: "keys probe", enabled: true } },
    });
    assert.equal(first.status, 201, `first create status ${first.status}`);
    const firstUuid = first.body?.entity?.uuid ?? first.body?.uuid;

    const dup = probe("/api/v1/entities/test_item", {
      method: "POST",
      body: { entity: { name, note: "keys probe second", enabled: false } },
    });
    if (dup.status === 409 && dup.body?.extra?.keys) {
      // the detail jsonb travels intact iff the keys object names the very
      // unique column that conflicted — never re-derived, never invented.
      const keysJson = JSON.stringify(dup.body.extra.keys);
      assert.ok(keysJson.includes("name"), `extra.keys must name the conflicting column 'name' — got ${keysJson.slice(0, 150)}`);
    } else {
      assert.fail(`precondition for the lossless proof missing — status ${dup.status}, keys ${JSON.stringify(dup.body?.extra?.keys ?? null)}`);
    }

    const current = probe(`/api/v1/entities/test_item/${firstUuid}`);
    const version = current.body?.entity?.version ?? current.body?.version;
    const del = probe(`/api/v1/entities/test_item/${firstUuid}?version=${version}`, { method: "DELETE" });
    assert.ok([200, 201, 204].includes(del.status), `keys-probe cleanup delete status ${del.status}`);
  });

  const passed = results.filter(([v]) => v === "PASS").length;
  const failed = results.filter(([v]) => v === "FAIL").length;
  console.log(`\n=== ${passed} PASS ${failed} FAIL ===`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(`spec infrastructure failure: ${err.message}`);
  process.exit(2);
});
