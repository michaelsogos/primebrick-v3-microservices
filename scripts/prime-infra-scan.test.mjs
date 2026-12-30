#!/usr/bin/env node
/**
 * prime-infra-scan.test.mjs — scan substrate (waker+avscan) belongs to the
 * prime-infra compose group (user directive 2026-12-19: "prime-avscan come
 * lo è seaweed è prime-infra — la sua resilienza non è una prova").
 *
 * END-USER TRUTH under test: when the infra is restarted with the canonical
 * command (`docker compose -f primebrick-workspace/infra/docker-compose.postgres.yml up -d`),
 * the waker comes back with it and the avscan container exists for the
 * waker to start — nobody needs to know a separate provisioning script
 * exists. The ephemeral avscan lifecycle (waker-start / idle-self-shutdown,
 * arch-object-storage.md:985) is NOT revoked: grouping ≠ lifecycle.
 *
 * Failure modes this spec catches:
 *  - services missing/misdeclared in the canonical compose file
 *  - seaweed credential drift between compose env and s3-config.json (the
 *    one true source — provision-avscan.mjs doctrine)
 *  - clamav volume project-prefixed (would orphan the existing signature DB)
 *  - live containers missing the prime-infra project label
 *  - provision script fighting compose with raw docker create/run
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const US_V3 = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const COMPOSE = resolve(US_V3, '..', 'primebrick-workspace', 'infra', 'docker-compose.postgres.yml');
const S3CONF = resolve(US_V3, '..', 'primebrick-workspace', 'infra', 'seaweedfs-conf', 's3-config.json');
const PROVISION = resolve(US_V3, 'scripts', 'provision-avscan.mjs');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, evidence) {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; failures.push(name); console.log(`  FAIL ${name} — ${evidence}`); }
}
const docker = (args) => {
  try {
    return execFileSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 15000, windowsHide: true }).trim();
  } catch { return null; }
};

console.log('prime-infra-scan spec — scan substrate grouping + lifecycle truth\n');

// ── A. compose file static truth ─────────────────────────────────────────
console.log('A. compose declarations');
const yml = existsSync(COMPOSE) ? readFileSync(COMPOSE, 'utf8') : '';
const wakerBlock = yml.match(/\n  waker:\n([\s\S]*?)(?=\n  \w|\nvolumes:|\nnetworks:|$)/)?.[1] ?? '';
const avscanBlock = yml.match(/\n  avscan:\n([\s\S]*?)(?=\n  \w|\nvolumes:|\nnetworks:|$)/)?.[1] ?? '';

check('A1 waker declared with image+restart+sock',
  /primebrick-waker:dev/.test(wakerBlock) && /unless-stopped/.test(wakerBlock) && /\/var\/run\/docker\.sock/.test(wakerBlock),
  `waker block: ${wakerBlock.slice(0, 200) || 'MISSING'}`);
check('A2 avscan declared ephemeral (restart no) with clamav volume',
  /primebrick-avscan:dev/.test(avscanBlock) && /restart:\s*["']?no["']?/.test(avscanBlock) && /primebrick-clamav-db/.test(avscanBlock),
  `avscan block: ${avscanBlock.slice(0, 200) || 'MISSING'}`);

// A3 — seaweed creds drift guard: compose env must equal the s3-config truth
const cred = JSON.parse(readFileSync(S3CONF, 'utf8'))?.identities?.[0]?.credentials?.[0] ?? {};
check('A3 seaweed creds in compose == s3-config.json truth (no drift)',
  cred.accessKey && new RegExp(`AVSCAN_SEAWEEDFS_ACCESS_KEY:\\s*${cred.accessKey}\\s*$`, 'm').test(avscanBlock)
    && new RegExp(`AVSCAN_SEAWEEDFS_SECRET_KEY:\\s*${cred.secretKey}\\s*$`, 'm').test(avscanBlock),
  `s3-config accessKey=${cred.accessKey ?? '?'} vs compose env mismatch`);

const volBlock = yml.match(/\n  primebrick-clamav-db:\n([\s\S]*?)(?=\n  \w|\nnetworks:|$)/)?.[1] ?? '';
check('A4 clamav volume carries explicit name (never project-prefixed)',
  /^\s*name:\s*primebrick-clamav-db\s*$/m.test(volBlock),
  `volume block: ${volBlock.slice(0, 150) || 'MISSING'} — the existing signature DB would be orphaned`);

// ── B. live container truth ───────────────────────────────────────────────
console.log('B. live state');
for (const c of ['primebrick-waker', 'primebrick-avscan']) {
  const label = docker(['inspect', '-f', '{{index .Config.Labels "com.docker.compose.project"}}', c]);
  check(`B1 ${c} carries prime-infra project label`, label === 'prime-infra', `label='${label}'`);
}
check('B2 waker running', docker(['inspect', '-f', '{{.State.Running}}', 'primebrick-waker']) === 'true',
  `state=${docker(['inspect', '-f', '{{.State.Status}}', 'primebrick-waker'])}`);
const avscanStatus = docker(['inspect', '-f', '{{.State.Status}}', 'primebrick-avscan']);
check('B3 avscan container exists (running or stopped — both legal)', avscanStatus !== null,
  'container missing — the waker would have nothing to start');

// ── C. provision script reconciled ───────────────────────────────────────
console.log('C. provisioning does not fight compose');
const prov = readFileSync(PROVISION, 'utf8');
check('C1 provision script never raw-creates the containers (compose owns lifecycle)',
  !/run\('docker', \[\s*'create'/.test(prov) && !/run\('docker', \[\s*'run', '-d'/.test(prov),
  'raw docker create/run still present — provisioning would fight the compose group');
check('C2 provision script delegates lifecycle to the canonical compose file',
  /docker-compose\.postgres\.yml/.test(prov) && /compose/.test(prov),
  'no compose delegation found');

console.log(`\n${pass} passed, ${fail} failed`);
if (failures.length) { console.log('failed:', failures.join(' | ')); }
process.exit(fail ? 1 : 0);
