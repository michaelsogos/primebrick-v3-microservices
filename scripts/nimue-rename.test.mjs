/**
 * nimue-rename.test.mjs — END-USER spec of the ai→nimue rename
 * (arch-dynamic-port-fabric R.23, sequence ratified at plan line 64:
 * first chapter of the BE+names migration, docker group + docker-dev
 * included). The truth as the platform sees it:
 *
 *  - the brick answers as service "nimue", healthy db+nats, at the
 *    universal address, from inside a docker-dev container grouped
 *    with the fleet (prime-bricks label)
 *  - wire identity moves completely: registry (both ghost rows cleaned),
 *    PG schema carrying every partitioned table with it, permission
 *    namespace, translations namespace, system-job triggers, NATS stream
 *  - consumers follow: zero hardcoded /svc/ai references survive in FE
 *    runtime+tests+e2e and BE — the gateway path is registry-driven and
 *    comes free, the hardcoded fossils are the breakage
 *  - host-process development is refused for the new brick — the
 *    container is the only way of working (docker-dev enforcement)
 *
 * The DOMAIN stays by design (ledgered R.23, user-overridable): entities
 * ai_conversation/ai_message/ai_cerebellum/ai_model/ai_telemetry keep
 * their industry-term names — the tables travel as nimue.ai_conversations
 * and that is honest; action names ai_chat/ai_docs_* are domain verbs;
 * the service display name stays "AI Assistants" because Nimue is the
 * internal codename, never user-facing vocabulary.
 *
 * Run: node --test scripts/nimue-rename.test.mjs
 *   (host; infra up. The brick is offline pre-rename — the migration
 *   boot IS the proof; RED is total and genuine.)
 */
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { test } from "node:test";

function shq(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", timeout: 30000, stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (e) {
    return `__ERR__ ${(e.stderr || e.message || "").toString().slice(0, 300)}`;
  }
}
function psql(sql) {
  return shq("docker", ["exec", "primebrick-postgres-18", "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c", sql]);
}

const BASE = "http://127.0.0.1:3004";

async function health() {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(`${BASE}/health`, { signal: ctrl.signal });
    return await res.json();
  } catch (e) {
    return { __err: String(e).slice(0, 100) };
  } finally {
    clearTimeout(t);
  }
}

function grepCount(out) {
  // git grep -c output is "<path>:<count>" — the count is the last segment.
  return Number(out.trim().split(":").pop());
}

test("N1: brick answers /health as service nimue — live identity, green db+nats", async () => {
  const body = await health();
  assert.equal(body.__err, undefined, `health fetch failed: ${body.__err}`);
  assert.equal(body.service, "nimue", `service is not nimue: ${body.service}`);
  assert.ok(body.instance_id && body.instance_id.length >= 8, "instance_id missing");
  assert.equal(body.checks?.db?.ok, true, `db check not green: ${JSON.stringify(body.checks)}`);
  assert.equal(body.checks?.nats?.ok, true, `nats check not green: ${JSON.stringify(body.checks)}`);
  // overall ok is NOT asserted: the llm check reflects the mistral backend,
  // offline since before the rename — a pre-existing condition, not wire truth.
});

test("N2: registry — exactly one online nimue at the universal address, zero ai rows of any status", () => {
  const rows = psql(
    "select count(*) || '|' || string_agg(base_url, ',') from public.service_registry where code='nimue' and status='online' and deleted_at is null",
  );
  const [count, urls] = rows.split("|");
  assert.equal(count, "1", `nimue online rows: ${rows}`);
  assert.equal(urls, "http://host.docker.internal:3004", `nimue base_url: ${urls}`);
  const ghost = psql("select count(*) from public.service_registry where code='ai'");
  assert.equal(ghost, "0", `ai wire-identity rows survive (both ghosts must die): ${ghost}`);
});

test("N3: schema nimue owns the machinery — partitioned tables travel with data continuity; schema ai gone", () => {
  const tables = psql("select count(*) from information_schema.tables where table_schema='nimue'");
  assert.ok(Number(tables) >= 60, `nimue tables: ${tables} (expected >=60 carried)`);
  const partitions = psql(
    "select count(*) from information_schema.tables where table_schema='nimue' and table_name like 'ai\\_conversations\\_p%'",
  );
  assert.ok(Number(partitions) >= 6, `conversation partitions did not travel: ${partitions}`);
  const machinery = psql(
    "select count(*) from information_schema.tables where table_schema='nimue' and table_name in ('config_entries','translations','ai_conversations','ai_messages','ai_cerebellum')",
  );
  assert.equal(machinery, "5", `nimue machinery tables present: ${machinery}/5`);
  const old = psql("select count(*) from information_schema.schemata where schema_name='ai'");
  assert.equal(old, "0", "schema ai still exists");
});

test("N4: permission namespace follows — nimue.* wired in the SDK artifact, zero ai.-prefixed permission strings", () => {
  const src = shq("git", ["-C", "D:/git/primebrick/primebrick-v3-sdk", "grep", "-c", '"nimue\\.', "--", "src/auth/permissions.ts"]);
  assert.ok(!src.startsWith("__ERR__") && grepCount(src) >= 10, `nimue.* permission strings in sdk: ${src} (expected >=10)`);
  const stale = shq("git", ["-C", "D:/git/primebrick/primebrick-v3-sdk", "grep", "-o", '"ai\\.[a-z_]', "--", "src/auth/permissions.ts"]);
  assert.ok(stale.startsWith("__ERR__") || stale === "", `ai.* permission namespace survives in sdk: ${stale.slice(0, 120)}`);
});

test("N5: translations namespace migrated — nimue.* keys live, zero ai.* keys survive", () => {
  const count = psql("select count(*) from nimue.translations where key like 'nimue.%'");
  assert.ok(Number(count) >= 1900, `nimue.* translation rows: ${count} (expected >=1900 migrated)`);
  const stale = psql("select count(*) from nimue.translations where key like 'ai.%'");
  assert.equal(stale, "0", `ai.* keys survive in translations: ${stale}`);
});

test("N6: system-job triggers follow — nimue.* live, zero live ai.* rows", () => {
  const live = psql(
    "select count(*) from chancellor.job_triggers where system_key in ('nimue.partition_maintenance','nimue.sequence_revive') and deleted_at is null",
  );
  assert.equal(live, "2", `nimue system jobs live: ${live}/2`);
  const stale = psql("select count(*) from chancellor.job_triggers where system_key like 'ai.%' and deleted_at is null");
  assert.equal(stale, "0", `live ai.* trigger rows survive: ${stale}`);
});

test("N7: consumers follow — zero hardcoded /svc/ai fossils in FE and BE", () => {
  // The fossil pattern is the service-code segment exactly: /svc/ai followed
  // by a path boundary — /svc/avalon and friends must NOT match.
  const fe = shq("git", ["-C", "D:/git/primebrick/primebrick-fe-v3", "grep", "-rl", "/svc/ai[/'\"`?]", "--", "src/"]);
  assert.ok(fe.startsWith("__ERR__") || fe === "", `FE files still referencing /svc/ai: ${fe.slice(0, 250)}`);
  const be = shq("git", ["-C", "D:/git/primebrick/primebrick-be-v3", "grep", "-rl", "/svc/ai[/'\"`?]", "--", "src/"]);
  assert.ok(be.startsWith("__ERR__") || be === "", `BE files still referencing /svc/ai: ${be.slice(0, 200)}`);
  const bind = shq("git", ["-C", "D:/git/primebrick/primebrick-fe-v3", "grep", "-c", "bindServiceApi('nimue'", "--", "src/lib/host-bindings.ts"]);
  assert.ok(!bind.startsWith("__ERR__") && grepCount(bind) >= 1, `host-bindings does not bind nimue: ${bind}`);
});

test("N8: docker — container primebrick-nimue-dev owns port 3004, grouped prime-bricks; zero primebrick-ai-dev", () => {
  const out = shq("docker", ["ps", "--filter", "name=^primebrick-nimue-dev$", "--format", "{{.Names}} {{.Status}}"]);
  assert.ok(out.includes("primebrick-nimue-dev") && out.includes("Up"), `nimue container not running: ${out}`);
  const label = shq("docker", ["inspect", "primebrick-nimue-dev", "--format", "{{index .Config.Labels \"com.docker.compose.project\"}}"]);
  assert.equal(label, "prime-bricks", `nimue container not grouped with the fleet: '${label}'`);
  const port = shq("docker", ["port", "primebrick-nimue-dev", "3004"]);
  assert.ok(port.length > 0, `port 3004 not bound on nimue container: '${port}'`);
  const old = shq("docker", ["ps", "-a", "--filter", "name=^primebrick-ai-dev$", "--format", "{{.Names}}"]);
  assert.equal(old, "", `primebrick-ai-dev fossil container survives: ${old}`);
});

test("N9: host-dev refusal — primebrick-nimue in the CONTAINER_MIGRATED enforcement set", () => {
  const out = shq("git", ["-C", "D:/git/primebrick/primebrick-us-v3", "grep", "-c", "primebrick-nimue", "--", "scripts/dev-hot.mjs"]);
  assert.ok(!out.startsWith("__ERR__") && grepCount(out) >= 1, `primebrick-nimue missing from host-dev refusal set: ${out}`);
});

test("N10: NATS system stream follows identity — NIMUE stream on nimue.* jobs, no AI stream", () => {
  const out = shq("docker", [
    "exec", "primebrick-nimue-dev",
    "bun", "/mnt/host/d/git/primebrick/primebrick-us-v3/nimue/scripts/stream-probe.mjs",
  ]);
  assert.ok(!out.startsWith("__ERR__"), `stream probe failed: ${out.slice(0, 200)}`);
  const line = out.split("\n").pop() ?? "";
  let parsed;
  try {
    parsed = JSON.parse(line);
  } catch {
    parsed = {};
  }
  assert.equal(parsed.ai_stream_present, false, `old AI stream survives: ${line.slice(0, 150)}`);
  assert.equal(parsed.nimue_stream_present, true, `NIMUE stream missing: ${line.slice(0, 150)}`);
});
