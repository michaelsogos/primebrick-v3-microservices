#!/usr/bin/env node
/**
 * docker-image-doctrine.test.mjs — the docker image doctrine is ENFORCED,
 * never documented-and-hoped (user directive 2026-12-21: "le docker image
 * devono essere ufficializzate in DOTTRINA e documentate per non sbagliare!
 * quale OS e VER, quale RUNTIME e VER, QUALI DEPS e TOOLS OS e VER, tutto
 * nel boilerplate alla fine").
 *
 * END-USER TRUTH under test: anyone building any platform image — fleet
 * service, infra custom, buildbox — reproduces the exact same machine the
 * doctrine ratifies, because every Dockerfile carries the doctrinal pins
 * and ONE canonical structural template exists (the boilerplate). A stale
 * or divergent pin is a loud failure here, never a silently rotting image.
 *
 * Canonical doc: docs/dev-guide/docker-images.mdx — THE contract. The pins
 * below mirror it; the spec fails if they drift apart (checked textually).
 *
 * Failure modes this spec catches:
 *  - a service/template/buildbox Dockerfile pinning a legacy or floating
 *    runtime (the 1.1.0 rot measured 2026-12-21: template + buildbox were
 *    never upgraded while the fleet was — artifacts unbuildable from source)
 *  - FROM lines without the doctrinal digest — a mutable tag is a floating
 *    pin in disguise (supply-chain + reproducibility)
 *  - a competing structural template surviving next to the boilerplate
 *  - the doctrine doc missing, unregistered, or missing a contract section
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const US_V3 = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WS = resolve(US_V3, '..');

// BUILDBOX pin: same bun version, debian build (glibc base — musl binary
// does not execute there, measured). Mirrored in the doc.
// THE doctrinal pins — mirrored verbatim in docs/dev-guide/docker-images.mdx.
// One upgrade procedure edits: this block, the doc, the Dockerfiles. The
// spec enforces the three never drift apart.
const RUNTIME_IMAGE = 'oven/bun:1.5.0-alpine';
const RUNTIME_DIGEST = 'sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645';
const RUNTIME_PIN = `${RUNTIME_IMAGE}@${RUNTIME_DIGEST}`;

// Glibc-native exception class (ratified amendment 2026-12-30): a service whose
// dependency tree carries a native addon with NO musl prebuild cannot boot on
// alpine — measured nimue: @huggingface/transformers → onnxruntime-node@1.30.0
// ships linux x64/arm64 GLIBC binaries only ("glibc-targeted native addons
// cannot be loaded on Alpine/musl even with gcompat" — the addon's own error).
// These services pin the DEBIAN build of the SAME bun version — the exact pin
// the buildbox already carries doctrinally (D3): same runtime version, same
// pinning discipline, different libc family. Membership is hand-written and
// audit-bearing by design: a service enters with its measured evidence here,
// never by convenience — musl-prebuild natives (sharp et al.) do NOT qualify.
const GLIBC_RUNTIME_PIN = 'oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8';
const GLIBC_NATIVE_SERVICES = new Set([
  'nimue', // @huggingface/transformers → onnxruntime-node — zero prebuild musl nel pacchetto (misura in-container 2026-12-30)
]);

// Mechanical census — never a hand-written list: a new service enters the
// gate by existing, not by someone remembering to add it (the waker was
// missed by exactly such a list on 2026-12-21 — the spec author himself).
const SERVICES = readdirSync(US_V3, { withFileTypes: true })
  .filter(d => d.isDirectory() && existsSync(resolve(US_V3, d.name, 'Dockerfile')))
  .map(d => d.name);

function dockerfileOf(service) {
  const p = resolve(US_V3, service, 'Dockerfile');
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
}

test('D1 — every fleet service pins the doctrinal runtime with digest, in every stage', () => {
  for (const svc of SERVICES) {
    const df = dockerfileOf(svc);
    assert.ok(df.length > 0, `${svc}/Dockerfile missing`);
    const froms = df.match(/^FROM .+$/gm) ?? [];
    assert.ok(froms.length > 0, `${svc}: no FROM line`);
    const expected = GLIBC_NATIVE_SERVICES.has(svc) ? GLIBC_RUNTIME_PIN : RUNTIME_PIN;
    for (const from of froms) {
      if (!from.includes('oven/bun')) continue; // infra bases (e.g. none today in services) censused separately
      assert.ok(
        from.includes(expected),
        `${svc}: '${from}' ≠ doctrinal pin ${expected}${GLIBC_NATIVE_SERVICES.has(svc) ? ' (glibc-native exception class)' : ''}`
      );
    }
  }
});

test('D2 — zero legacy or floating runtime pins anywhere in the platform', () => {
  const offenders = [];
  const scan = (file, label) => {
    if (!existsSync(file)) return;
    const txt = readFileSync(file, 'utf8');
    for (const line of txt.split('\n')) {
      if (/^\s*#/.test(line)) continue;
      if (/oven\/bun:1\.1\./.test(line)) offenders.push(`${label}: legacy 1.1.x pin — ${line.trim()}`);
      if (/FROM\s+oven\/bun(?::latest)?[\s$]/.test(line) || /FROM\s+oven\/bun\s/.test(line)) offenders.push(`${label}: floating bun tag — ${line.trim()}`);
      if (/:latest[\s@]/.test(line) && line.startsWith('FROM')) offenders.push(`${label}: latest tag — ${line.trim()}`);
    }
  };
  for (const svc of SERVICES) scan(resolve(US_V3, svc, 'Dockerfile'), svc);
  scan(resolve(US_V3, 'docker-templates', 'Dockerfile.microservice'), 'docker-templates');
  scan(resolve(US_V3, 'lancelot', 'infra', 'postgres-custom', 'Dockerfile'), 'postgres-custom');
  scan(resolve(US_V3, 'lancelot', 'infra', 'mistralrs-custom', 'Dockerfile'), 'mistralrs-custom');
  scan(resolve(WS, 'primebrick-workspace', 'scripts', 'buildbox.Dockerfile'), 'buildbox');
  assert.deepEqual(offenders, [], `floating/legacy pins:\n${offenders.join('\n')}`);
});

const BUILDBOX_BUN_PIN = 'oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8';

test('D3 — buildbox toolchain carries the same bun runtime as the fleet', () => {
  const bb = readFileSync(resolve(WS, 'primebrick-workspace', 'scripts', 'buildbox.Dockerfile'), 'utf8');
  assert.ok(
    bb.includes(BUILDBOX_BUN_PIN),
    `buildbox must COPY bun from ${BUILDBOX_BUN_PIN} — same VERSION as the fleet but the DEBIAN build: the alpine/musl binary does not execute on the glibc base (measured 2026-12-21)`
  );
});

test('D4 — doctrine doc exists, registered, and carries every contract section', () => {
  const doc = resolve(US_V3, 'docs', 'dev-guide', 'docker-images.mdx');
  assert.ok(existsSync(doc), 'docs/dev-guide/docker-images.mdx missing — the doctrine is unwritten');
  const txt = readFileSync(doc, 'utf8');
  for (const needle of [
    RUNTIME_IMAGE,
    RUNTIME_DIGEST,
    'Alpine',
    'git', 'openssh', 'ca-certificates',
    'upgrade',
  ]) {
    assert.ok(txt.includes(needle), `docker-images.mdx missing contract element: ${needle}`);
  }
  const order = JSON.parse(readFileSync(resolve(US_V3, 'docs', 'dev-guide', '_order.json'), 'utf8'));
  assert.ok(order.pages.includes('docker-images'), 'docker-images not registered in _order.json');
});

test('D5 — the boilerplate is the ONLY structural template (no competing duplicate)', () => {
  assert.ok(
    !existsSync(resolve(US_V3, 'docker-templates', 'Dockerfile.microservice')),
    'docker-templates/Dockerfile.microservice still exists — two competing truths measured rotting apart (template pinned 1.1.0 while boilerplate was 1.4.2). The boilerplate IS the template.'
  );
  const boiler = dockerfileOf('boilerplate');
  assert.ok(boiler.includes(RUNTIME_PIN), 'boilerplate must carry the doctrinal pin — clones inherit it verbatim');
});

test('D7 — live: running dev containers report the doctrinal bun version', async () => {
  const { execFileSync } = await import('node:child_process');
  // The version derives from the pin, never hand-written — the next upgrade
  // edits ONE place. Containers censused from the SAME mechanical service
  // census as D1: fleet bricks only — website (vite/node) and vault/nats/
  // redis (infra) carry no bun by design and are not the fleet.
  const doctrinalVersion = RUNTIME_IMAGE.replace('oven/bun:', '').replace(/-alpine$/, '');
  const fleetContainers = SERVICES.map(s => `primebrick-${s}-dev`);
  fleetContainers.push('primebrick-galahad'); // legacy container naming (no -dev suffix), censused in dev-stack
  let running;
  try {
    running = execFileSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' }).split('\n').map(n => n.trim());
  } catch { return; } // no docker here — static contract still enforced
  const names = fleetContainers.filter(c => running.includes(c));
  if (names.length === 0) return;
  const drift = [];
  for (const n of names) {
    try {
      const v = execFileSync('docker', ['exec', n, 'bun', '--version'], { encoding: 'utf8', timeout: 15000 }).trim();
      if (v !== doctrinalVersion) drift.push(n + ': ' + v);
    } catch { drift.push(n + ': probe failed'); }
  }
  assert.deepEqual(drift, [], 'containers off-doctrine: ' + drift.join('; '));
});

test('D6 — infra custom images carry explicit version pins (never implicit latest)', () => {
  for (const [label, rel] of [
    ['postgres-custom', resolve(US_V3, 'lancelot', 'infra', 'postgres-custom', 'Dockerfile')],
    ['mistralrs-custom', resolve(US_V3, 'lancelot', 'infra', 'mistralrs-custom', 'Dockerfile')],
  ]) {
    if (!existsSync(rel)) continue;
    const froms = readFileSync(rel, 'utf8').match(/^FROM .+$/gm) ?? [];
    for (const from of froms) {
      if (/ AS /.test(from) && !/:/.test(from.split(' AS ')[0].replace('FROM ', ''))) {
        assert.fail(`${label}: '${from}' carries no version tag — implicit :latest is a floating pin`);
      }
      assert.ok(/:[^\s@]+/.test(from), `${label}: '${from}' unpinned`);
    }
  }
});
