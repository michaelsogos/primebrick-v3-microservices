/**
 * kay-rename.test.mjs — END-USER spec of the webhook→kay re-arch+rename
 * (arch-dynamic-port-fabric R.15). The truth as the platform sees it:
 *
 *  - the brick boots HEALTHY in docker as "kay" — impossible pre-rename
 *    because serviceCode "webhook" put the system jobs inside the ingress
 *    catch-all webhook.> (intra-stream overlap, fatal — 340 host crashloops)
 *  - the ingress PUBLIC contract survives the rename verbatim: the path
 *    /webhook/<code>/<intent> keeps the 401 wall and accepts+durably queues
 *    authentic posts — domain vocabulary never renames
 *  - wire identity moves completely: registry, schema, translations
 *
 * Run: node --test scripts/kay-rename.test.mjs
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";

function shq(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (e) {
    return `__ERR__ ${(e.stderr || e.message || "").toString().slice(0, 200)}`;
  }
}
function psql(sql) {
  return shq("docker", ["exec", "primebrick-postgres-18", "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c", sql]);
}

const PROBE_KEY = `kay-spec-${randomBytes(12).toString("hex")}`;
const PROBE_HASH = createHash("sha256").update(PROBE_KEY, "utf8").digest("hex");

async function post(path, headers, body) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(`http://127.0.0.1:3005${path}`, {
      method: "POST",
      headers,
      body,
      signal: ctrl.signal,
    });
    clearTimeout(t);
    const text = await res.text();
    return { status: res.status, text };
  } catch (e) {
    return { status: 0, text: String(e).slice(0, 120) };
  }
}

// Probe key lifecycle — minted before the ingress gates, destroyed after.
function mintKey() {
  const out = psql(
    `insert into public.api_keys (uuid, key_hash, key_prefix, name, permissions, is_system, is_active, created_at, created_by, updated_at, updated_by, version) ` +
      `values (gen_random_uuid(), '${PROBE_HASH}', '${PROBE_KEY.slice(0, 12)}', 'kay-spec-probe', '[]'::jsonb, false, true, now(), 'kay-spec', now(), 'kay-spec', 1) returning uuid`,
  );
  return !out.startsWith("__ERR__");
}
function dropKey() {
  psql(`delete from public.api_keys where key_hash='${PROBE_HASH}'`);
}

test("K1: brick answers /health as service kay — green, live identity", async () => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 5000);
  let body;
  try {
    const res = await fetch("http://127.0.0.1:3005/health", { signal: ctrl.signal });
    body = await res.json();
  } catch (e) {
    body = { __err: String(e).slice(0, 100) };
  } finally {
    clearTimeout(t);
  }
  assert.equal(body.__err, undefined, `health fetch failed: ${body.__err}`);
  assert.equal(body.service, "kay", `service is not kay: ${body.service}`);
  assert.equal(body.ok, true, `overall health not green: ${JSON.stringify(body).slice(0, 200)}`);
  assert.ok(body.instance_id && body.instance_id.length >= 8, "instance_id missing");
});

test("K2: registry — exactly one online kay at the universal address, zero webhook rows", () => {
  const kay = psql(
    "select count(*) || '|' || string_agg(base_url, ',') from public.service_registry where code='kay' and status='online' and deleted_at is null",
  );
  const [count, urls] = kay.split("|");
  assert.equal(count, "1", `kay online rows: ${kay}`);
  assert.equal(urls, "http://host.docker.internal:3005", `kay base_url: ${urls}`);
  const ghost = psql("select count(*) from public.service_registry where code='webhook'");
  assert.equal(ghost, "0", `webhook wire-identity rows survive: ${ghost}`);
});

test("K3: schema kay owns the machinery tables — schema webhook gone", () => {
  const kayTables = psql(
    "select count(*) from information_schema.tables where table_schema='kay' and table_name in ('config_entries','translations','sequences')",
  );
  assert.equal(kayTables, "3", `kay machinery tables: ${kayTables}`);
  const old = psql("select count(*) from information_schema.schemata where schema_name='webhook'");
  assert.equal(old, "0", "schema webhook still exists");
});

test("K4a: the DMZ wall lives — POST /webhook/herald/probe without key is rejected", async () => {
  const res = await post("/webhook/herald/kay-spec-probe", { "Content-Type": "application/json" }, JSON.stringify({ probe: true }));
  assert.equal(res.status, 401, `expected 401 wall, got ${res.status}: ${res.text.slice(0, 120)}`);
});

test("K4b: ingress contract intact — authentic POST accepted + durably queued (seq>0)", async (t) => {
  assert.equal(mintKey(), true, "probe key mint failed");
  t.after(() => dropKey());
  const res = await post(
    "/webhook/herald/kay-spec-probe",
    { "Content-Type": "application/json", authorization: `ApiKey ${PROBE_KEY}` },
    JSON.stringify({ probe: "kay-spec", at: new Date().toISOString() }),
  );
  assert.equal(res.status, 200, `expected 200 received, got ${res.status}: ${res.text.slice(0, 200)}`);
  const body = JSON.parse(res.text);
  assert.equal(body.received, true, `received flag: ${res.text.slice(0, 150)}`);
  assert.ok(Number(body.seq) > 0, `JetStream seq not positive — durable capture unproven: ${res.text.slice(0, 150)}`);
});

test("K4c: unknown service is 404 even with a valid key (registration-driven routing intact)", async (t) => {
  assert.equal(mintKey(), true, "probe key mint failed");
  t.after(() => dropKey());
  const res = await post(
    "/webhook/no-such-service-kay-spec/probe",
    { "Content-Type": "application/json", authorization: `ApiKey ${PROBE_KEY}` },
    JSON.stringify({ probe: true }),
  );
  assert.equal(res.status, 404, `expected 404 unknown service, got ${res.status}: ${res.text.slice(0, 120)}`);
});

test("K5: translations namespace kay migrated (brick-owned keys follow identity)", () => {
  const count = psql("select count(*) from kay.translations where key like 'kay.%'");
  assert.ok(Number(count) > 0, `kay.* translation rows: ${count}`);
});
