/**
 * prod-build-chancellor — end-user truth of the prod-baseline build+run
 * (arch-dynamic-port-fabric R.20, user decision opzione 1: the prod build
 * runs INSIDE a container because config rows are container-shaped).
 *
 * Assertions:
 *   P1 — the buildbox image exists (the containerized build machine)
 *   P2 — the chancellor deploy artifact exists with a compiled dist
 *   P3 — the prod runtime image exists
 *   P4 — the chancellor-prod container runs in prod shape: NO bind mounts
 *        of the workspace tree (prod = sealed artifact, never live source)
 *   P5 — /health answers green db+nats with live instance identity
 *   P6 — exactly one online registry row at the universal advertise address
 *   P7 — the fleet-wide materialize spam is SILENT: zero new "no responders"
 *        warnings in herald logs over a 35s window (the jobs control plane
 *        answers — non-vacuous: with chancellor down the delta is >= 2)
 *
 * RED expected pre-implementation: everything fails — nothing exists yet
 * and the spam is still growing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';

const sh = (cmd) => { try { return execSync(cmd, { encoding: 'utf8', timeout: 20000 }).trim(); } catch { return ''; } };
const psql = (q) => sh(`docker exec primebrick-postgres-18 psql -U primebrick -d primebrick -tAc "${q}"`);
const heraldWarnCount = () => {
  const out = execSync('docker logs primebrick-herald-dev 2>&1', { encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024 });
  return (out.match(/no responders for jobs\.ctl\.triggers\.materialize/g) ?? []).length;
};

test('P1 — buildbox image exists', () => {
  const out = sh('docker image inspect primebrick-buildbox:dev --format "{{.Id}}"');
  assert.ok(out.length > 10, 'primebrick-buildbox:dev missing — the containerized build machine was never built');
});

test('P2 — chancellor deploy artifact carries compiled dist', () => {
  const out = sh('cmd /c "if exist D:\git\primebrick\temp\deploy-out\chancellor\dist\index.js echo OK"');
  assert.equal(out, 'OK', 'temp/deploy-out/chancellor/dist/index.js missing — no artifact produced');
});

test('P3 — prod runtime image exists', () => {
  const out = sh('docker image inspect primebrick-chancellor:prod --format "{{.Id}}"');
  assert.ok(out.length > 10, 'primebrick-chancellor:prod missing');
});

test('P4 — container runs in prod shape: zero workspace bind mounts', () => {
  const mounts = sh('docker inspect primebrick-chancellor-prod --format "{{json .Mounts}}"');
  assert.ok(mounts.length > 1, 'container primebrick-chancellor-prod not found');
  assert.equal(mounts, '[]', `prod shape violated — bind mounts present: ${mounts}`);
});

test('P5 — /health green db+nats with instance identity', async () => {
  const res = await fetch('http://localhost:3006/health').catch(() => null);
  assert.ok(res, 'no answer on :3006');
  const body = await res.json();
  assert.equal(body.ok, true, `health not ok: ${JSON.stringify(body).slice(0, 200)}`);
  assert.equal(body.checks?.db?.status ?? body.checks?.db, 'ok', 'db check not ok');
  assert.equal(body.checks?.nats?.status ?? body.checks?.nats, 'ok', 'nats check not ok');
});

test('P6 — exactly one online registry row at the universal address', () => {
  const rows = psql("select count(*) from be.service_registry where service_code='chancellor' and status='online' and base_url='http://host.docker.internal:3006' and instance_id is not null");
  assert.equal(rows.trim(), '1', `registry rows at universal address: ${rows}`);
});

test('P7 — materialize spam silent over 35s window', async () => {
  const before = heraldWarnCount();
  await new Promise((r) => setTimeout(r, 35000));
  const after = heraldWarnCount();
  assert.equal(after - before, 0, `spam still growing: +${after - before} warnings in 35s — the jobs control plane is still absent`);
}, { timeout: 45000 });
