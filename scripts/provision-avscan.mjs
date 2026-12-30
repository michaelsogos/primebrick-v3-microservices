#!/usr/bin/env node
/**
 * provision-avscan — one-shot idempotent provisioning for the S4.5 async
 * scan pipeline substrate:
 *
 *   1. builds the waker image (primebrick-waker:dev) if missing
 *   2. bundles the avscan worker (bun build — workspace deps resolved on
 *      the host) and builds its image (primebrick-avscan:dev) if missing
 *   3. creates the avscan container STOPPED if missing — it must NEVER be
 *      started by provisioning: the waker owns its lifecycle (start on
 *      work), the worker owns its death (idle self-shutdown)
 *   4. ensures the waker container is RUNNING — the waker is substrate
 *      infra (~15MiB), its lifetime is the docker daemon's, not the dev
 *      stack's (same doctrine as postgres/nats/seaweed containers)
 *
 * Usage:
 *   node provision-avscan.mjs            idempotent ensure
 *   node provision-avscan.mjs --rebuild  force-rebuild both images + recreate avscan container
 *
 * The spec (object-storage-s4-5) invokes this in its setup — the test must
 * be self-provisioning, never dependent on manual host state.
 */
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const US_V3 = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AVSCAN_DIR = resolve(US_V3, 'avscan');
const WAKER_DIR = resolve(US_V3, 'waker');
const REBUILD = process.argv.includes('--rebuild');

const CLAMAV_VOLUME = 'primebrick-clamav-db';
const AVSCAN_IMAGE = 'primebrick-avscan:dev';
// plain fleet naming (prime-infra reshape 2026-12-28): containers are
// compose-declared as avscan/waker — provisioning must CONVERGE on them,
// never spawn legacy-named duplicates that steal wake tokens.
const AVSCAN_CONTAINER = 'avscan';
const WAKER_IMAGE = 'primebrick-waker:dev';
const WAKER_CONTAINER = 'waker';

const run = (cmd, args, opts = {}) => {
  console.log(`+ ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { stdio: 'inherit', windowsHide: true, ...opts });
};
const probe = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 15000, windowsHide: true }).trim();
  } catch {
    return null;
  }
};

const imageExists = (image) => probe('docker', ['image', 'inspect', image]) !== null;
const containerExists = (name) => probe('docker', ['inspect', '-f', '{{.State.Status}}', name]) !== null;
const containerRunning = (name) => probe('docker', ['inspect', '-f', '{{.State.Running}}', name]) === 'true';

// ── 1. waker bundle + image ───────────────────────────────────────────────
if (REBUILD || !imageExists(WAKER_IMAGE) || !existsSync(resolve(WAKER_DIR, 'dist', 'index.js'))) {
  run('bun', ['build', 'src/index.ts', '--outdir', 'dist', '--target', 'bun'], { cwd: WAKER_DIR, shell: process.platform === 'win32' });
  run('docker', ['build', '-t', WAKER_IMAGE, WAKER_DIR]);
} else {
  console.log(`image ${WAKER_IMAGE} present — skipped (use --rebuild to force)`);
}

// ── 2. avscan bundle + image ──────────────────────────────────────────────
// The bundle is host-built: bun resolves workspace:* deps through the
// monorepo node_modules, producing ONE self-contained file the image copies.
// seaweed credential resolution — the credentials are an EXTERNAL system
// credential (patch 20261215100000 doctrine): they must match the seaweed
// SERVER's own config, which is the one true source. The dev values live in
// primebrick-workspace/infra/seaweedfs-conf/s3-config.json — provisioning reads
// them there. Container-env injection keeps the worker PG-free by
// construction; the storage service's vault copies are its own runtime
// resolution, never the worker's business.
if (REBUILD || !imageExists(AVSCAN_IMAGE) || !existsSync(resolve(AVSCAN_DIR, 'dist', 'index.js'))) {
  run('bun', ['build', 'src/index.ts', '--outdir', 'dist', '--target', 'bun'], { cwd: AVSCAN_DIR, shell: process.platform === 'win32' });
  run('docker', ['build', '-t', AVSCAN_IMAGE, AVSCAN_DIR]);
} else {
  console.log(`image ${AVSCAN_IMAGE} present — skipped (use --rebuild to force)`);
}

// ── 3. clamav signature volume ────────────────────────────────────────────
if (!probe('docker', ['volume', 'inspect', CLAMAV_VOLUME])) {
  run('docker', ['volume', 'create', CLAMAV_VOLUME]);
}

// ── 4. scan-substrate containers — lifecycle delegated to compose ──────────
// User directive 2026-12-19: "prime-avscan come lo è seaweed è prime-infra".
// The waker+avscan service definitions live in the canonical infra compose
// file (primebrick-workspace/infra/docker-compose.postgres.yml) so an infra
// restart resurrects them by construction. This script NEVER raw-creates the
// containers anymore: it asks compose to reconcile exactly these two
// services. compose up starts avscan once — it drains any JetStream scan
// backlog (the crash-recovery case) and self-exits into the stopped state
// the waker can start. Ephemeral lifecycle unchanged (arch-object-storage
// :985): waker-start / idle-self-shutdown, never daemon-revived.
const COMPOSE_FILE = resolve(US_V3, '..', 'primebrick-workspace', 'infra', 'docker-compose.postgres.yml');
const composeProbe = probe('docker', ['compose', '-f', COMPOSE_FILE, 'config', '--quiet']);
if (composeProbe === null) {
  // compose config --quiet exits non-zero on ANY error and prints nothing on
  // success — probe() returns null both when docker-compose is missing AND
  // when the file is invalid; either way the honest move is to surface it.
  console.error(`compose file invalid or docker-compose missing: ${COMPOSE_FILE}`);
  process.exit(1);
}
run('docker', ['compose', '-f', COMPOSE_FILE, 'up', '-d', 'waker', 'avscan']);
console.log('scan-substrate services reconciled via compose (prime-infra group)');

console.log('provision-avscan: done');
