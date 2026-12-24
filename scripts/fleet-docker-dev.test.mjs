/**
 * fleet-docker-dev.test.mjs — END-USER spec of the docker-dev fleet migration
 * wave (arch-dynamic-port-fabric R.13+). The truth as the user sees it: every
 * migrated brick answers its health endpoint at its published port with a
 * live instance identity, registers itself in service_registry at the
 * universal transition address (host.docker.internal — reachable host-side
 * AND intra-fabric, measured R.11), and the container owns the port.
 *
 * Per-brick nuance: nimue's `llm` health check reflects the host llama.cpp
 * server being up or not — environmental, orthogonal to migration. The spec
 * asserts the migration truth (reachability + db/nats green + identity +
 * registry), never the state of an external dev model server.
 *
 * Run: node --test scripts/fleet-docker-dev.test.mjs
 */
import { execFileSync } from "node:child_process";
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
async function health(port) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: ctrl.signal });
    clearTimeout(t);
    return await res.json();
  } catch (e) {
    return { __err: String(e).slice(0, 120) };
  }
}

const FLEET = [
  { code: "herald", port: 3008, overall: true },
  { code: "crm", port: 3007, overall: true },
  { code: "avalon", port: 3009, overall: true },
  { code: "nimue", port: 3004, overall: false },
  { code: "kay", port: 3005, overall: true },
];

for (const brick of FLEET) {
  test(`F-${brick.code}: brick answers /health with live identity and green db+nats`, async () => {
    const body = await health(brick.port);
    assert.equal(body.__err, undefined, `health fetch failed: ${body.__err}`);
    assert.equal(body.service, brick.code, `service mismatch: ${body.service}`);
    assert.ok(body.instance_id && body.instance_id.length >= 8, `instance_id missing: ${JSON.stringify(body).slice(0, 150)}`);
    assert.equal(body.checks?.db?.ok, true, `db check not green: ${JSON.stringify(body.checks)}`);
    assert.equal(body.checks?.nats?.ok, true, `nats check not green: ${JSON.stringify(body.checks)}`);
    if (brick.overall) {
      assert.equal(body.ok, true, `overall health not green: ${JSON.stringify(body).slice(0, 250)}`);
    }
  });

  test(`F-${brick.code}-registry: exactly one online row at the universal address with instance_id`, () => {
    const out = psql(
      `select count(*) || '|' || string_agg(base_url, ',') || '|' || string_agg(coalesce(instance_id,'NULL'), ',') ` +
        `from public.service_registry where code='${brick.code}' and status='online' and deleted_at is null`,
    );
    const [count, urls, ids] = out.split("|");
    assert.equal(count, "1", `expected exactly 1 online row, got: ${out}`);
    assert.equal(urls, `http://host.docker.internal:${brick.port}`, `base_url not the universal address: ${urls}`);
    assert.ok(ids && ids !== "NULL" && ids.length >= 8, `instance_id missing in registry: ${out}`);
  });

  test(`F-${brick.code}-container: docker container primebrick-${brick.code}-dev owns the runtime`, () => {
    const out = shq("docker", ["ps", "--filter", `name=primebrick-${brick.code}-dev`, "--format", "{{.Names}} {{.Status}}"]);
    assert.ok(out.includes(`primebrick-${brick.code}-dev`), `container not running: ${out}`);
    assert.ok(out.includes("Up"), `container not up: ${out}`);
  });
}

test("F-fleet: no migrated brick crashlooping (restart count bounded)", () => {
  for (const brick of FLEET) {
    const out = shq("docker", ["inspect", `primebrick-${brick.code}-dev`, "--format", "{{.RestartCount}}"]);
    const n = Number(out);
    assert.ok(Number.isFinite(n) && n < 5, `primebrick-${brick.code}-dev restart count ${out} — crashloop signal`);
  }
});
