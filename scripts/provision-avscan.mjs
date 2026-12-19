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

const NETWORK = 'primebrick-infra-net';
const CLAMAV_VOLUME = 'primebrick-clamav-db';
const AVSCAN_IMAGE = 'primebrick-avscan:dev';
const AVSCAN_CONTAINER = 'primebrick-avscan';
const WAKER_IMAGE = 'primebrick-waker:dev';
const WAKER_CONTAINER = 'primebrick-waker';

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
// primebrick-be-v3/infra/seaweedfs-conf/s3-config.json — provisioning reads
// them there. Container-env injection keeps the worker PG-free by
// construction; the storage service's vault copies are its own runtime
// resolution, never the worker's business.
const S3_CONFIG = resolve(US_V3, '..', 'primebrick-be-v3', 'infra', 'seaweedfs-conf', 's3-config.json');
function seaweedCreds() {
  if (!existsSync(S3_CONFIG)) throw new Error(`seaweed s3-config.json missing at ${S3_CONFIG} — the dev infra truth is absent`);
  const conf = JSON.parse(readFileSync(S3_CONFIG, 'utf8'));
  const cred = conf?.identities?.[0]?.credentials?.[0];
  if (!cred?.accessKey || !cred?.secretKey) throw new Error('s3-config.json carries no usable credential pair');
  return cred;
}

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

// ── 4. avscan container — CREATED, NEVER STARTED ──────────────────────────
if (REBUILD && containerExists(AVSCAN_CONTAINER)) {
  run('docker', ['rm', '-f', AVSCAN_CONTAINER]);
}
if (!containerExists(AVSCAN_CONTAINER)) {
  run('docker', [
    'create',
    '--name', AVSCAN_CONTAINER,
    '--network', NETWORK,
    '--restart', 'no', // ephemeral BY DESIGN — lifecycle is waker-start / idle-self-shutdown, never daemon restart
    '-e', 'AVSCAN_DATABASE_URL=postgres://primebrick:primebrick_dev@postgres:5432/primebrick',
    '-e', 'AVSCAN_NATS_URL=nats://nats:4222',
    '-e', 'AVSCAN_SEAWEEDFS_S3_ENDPOINT=http://seaweedfs:8333',
    // writeback rework (2026-12-18): the scanner is PG-free — seaweed
    // credentials arrive env-injected, read from the seaweed server's own
    // config (the one true source — never a database copy).
    '-e', `AVSCAN_SEAWEEDFS_ACCESS_KEY=${seaweedCreds().accessKey}`,
    '-e', `AVSCAN_SEAWEEDFS_SECRET_KEY=${seaweedCreds().secretKey}`,
    '-v', `${CLAMAV_VOLUME}:/var/lib/clamav`,
    AVSCAN_IMAGE,
  ]);
  console.log(`container ${AVSCAN_CONTAINER} created STOPPED — the waker owns its lifecycle`);
} else {
  console.log(`container ${AVSCAN_CONTAINER} exists — left untouched (running or stopped, not provisioning's business)`);
}

// ── 5. waker container — always-on substrate ──────────────────────────────
if (containerRunning(WAKER_CONTAINER)) {
  console.log(`container ${WAKER_CONTAINER} already running`);
} else {
  if (containerExists(WAKER_CONTAINER)) {
    if (REBUILD) {
      run('docker', ['rm', '-f', WAKER_CONTAINER]);
    } else {
      run('docker', ['start', WAKER_CONTAINER]);
      console.log(`container ${WAKER_CONTAINER} started`);
      process.exit(0);
    }
  }
  run('docker', [
    'run', '-d',
    '--name', WAKER_CONTAINER,
    '--network', NETWORK,
    '--restart', 'unless-stopped', // substrate infra — same doctrine as postgres/nats containers
    '-e', 'WAKER_NATS_URL=nats://nats:4222',
    '-v', '/var/run/docker.sock:/var/run/docker.sock',
    WAKER_IMAGE,
  ]);
  console.log(`container ${WAKER_CONTAINER} running — wake listener active`);
}

console.log('provision-avscan: done');
