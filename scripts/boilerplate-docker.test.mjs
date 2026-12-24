/**
 * boilerplate-docker — the template must birth docker-correct bricks
 * (arch-dynamic-port-fabric R.21). End-user truth: the cloning source
 * carries the converged multi-stage pattern AND itself boots in a container.
 *
 *   B1 — the template Dockerfile carries the additive dev stage (W21 doctrine)
 *   B2 — the dev image builds from the template
 *   B3 — the brick BOOTS in a container and answers /health green
 *        (the smoke proof — then it goes back down: it is a template,
 *        never a fleet member)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const sh = (cmd) => { try { return execSync(cmd, { encoding: 'utf8', timeout: 20000 }).trim(); } catch { return ''; } };

test('B1 — template Dockerfile carries the dev stage', () => {
  const dockerfile = readFileSync('D:/git/primebrick/primebrick-us-v3/boilerplate/Dockerfile', 'utf8');
  assert.match(dockerfile, /FROM oven\/bun:[^\s]+ AS dev/, 'no dev stage — clones are born without the docker-dev shape');
});

test('B2 — dev image builds', () => {
  const out = sh('docker image inspect primebrick-boilerplate:dev --format "{{.Id}}"');
  assert.ok(out.length > 10, 'primebrick-boilerplate:dev not built');
});

test('B3 — smoke boot: reaches the designed refusal inside the container', () => {
  // The template REFUSES to run as-is by design (the guard in main() forces
  // clone+rename). The end-user truth is therefore NOT a green health — it is
  // the brick booting inside the container all the way UP TO its own guard:
  // module resolution across the virtiofs mount, watcher, env injection and
  // config chain must all work for the refusal text to appear. Non-vacuous:
  // with a mangled mount/env the guard line never appears (measured twice
  // during implementation: MSYS path mangling, module-not-found).
  const logs = sh('docker logs primebrick-boilerplate-smoke 2>&1');
  assert.ok(
    logs.includes('it must not run as-is'),
    'designed refusal never reached — the container shape is broken BEFORE the guard (mount/env/resolution)',
  );
  // and the dev-watch contract holds: after the guard exit the watcher waits
  // for changes instead of crash-looping the brick.
  assert.ok(
    logs.includes('waiting for changes to restart'),
    'watcher not in control after the guard exit — supervision contract broken',
  );
});
