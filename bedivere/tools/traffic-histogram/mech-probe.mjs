/**
 * mech-probe — meccanica empirica del rate limiter nella flotta reale a due repliche.
 *
 * TASK 22/23 security-lane — le misure iter2/iter3 contraddicono il modello a
 * densita': serve la meccanica VERA, misurata non teorizzata:
 *   Fase A: config effettiva per-istanza — TTL della chiave fresca creata da una
 *           richiesta PINNATA su ciascuna replica (la chiave nasce con duration
 *           della config che quella replica applica DAVVERO)
 *   Fase B: fuoco sequenziale controllato pinnato su crm UAT — conteggio consumi
 *           vs richieste (1:1?), eventi would-block per container, retry_after
 *   Fase C: idem pinnato su crm-compliance — la divergenza, se esiste, appare qui
 *
 * MAI durante la spec curve. Config attesa live: 300/300 shadow enforce=false.
 * Run: bun mech-probe.mjs
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { readBrickLogsAllInstances, parseWouldBlockEvents } from './would-block-harvest.mjs';

const GATEWAY = 'http://127.0.0.1:3001';
const LIST_PATH = '/svc/crm/api/v1/entities/customer/list?page_size=50&page=1';
const CRM_UAT = 'ca052b59f8ed';
const CRM_COMPLIANCE = 'crm-compliance';

function psql(sql) {
  const r = spawnSync('docker', ['exec', '-i', 'postgres', 'psql', '-U', 'primebrick', '-d', 'primebrick', '-qAt', '-c', sql], { encoding: 'utf8', timeout: 15000 });
  return (r.stdout ?? '').trim();
}
function redis(...args) {
  const r = spawnSync('docker', ['exec', 'redis', 'redis-cli', ...args.map(String)], { encoding: 'utf8', timeout: 10000 });
  return (r.stdout ?? '').trim();
}
function keysFor(uuid) {
  return redis('--scan', '--pattern', `primebrick:security_rate_limit:*${uuid}*`).split('\n').filter(Boolean);
}
function keyState(uuid) {
  const keys = keysFor(uuid);
  return keys.map((k) => ({ key: k.replace('primebrick:security_rate_limit:', ''), count: Number(redis('GET', k) || 0), ttl: Number(redis('TTL', k)) }));
}
function delKeys(uuid) {
  for (const k of keysFor(uuid)) redis('DEL', k);
}
async function fire(cookie, pin) {
  const headers = { cookie };
  if (pin) headers['x-pb-instance-pin'] = pin;
  const r = await fetch(`${GATEWAY}${LIST_PATH}`, { headers });
  return r.status;
}

const report = { generated_at: new Date().toISOString(), config_db: {}, phases: {} };
report.config_db = {
  points: psql("SELECT value FROM system.config_entries WHERE key='security_rate_limit_authed_user_points' AND deleted_at IS NULL"),
  duration: psql("SELECT value FROM system.config_entries WHERE key='security_rate_limit_authed_user_duration_sec' AND deleted_at IS NULL"),
  enforce: psql("SELECT value FROM system.config_entries WHERE key='security_rate_limit_authed_enforce' AND deleted_at IS NULL"),
};
console.log('config db live:', JSON.stringify(report.config_db));

const { mintEphemeralAdminActor, loginActor, destroyEphemeralActor } = await import(
  new URL('../../../../primebrick-workspace/scripts/test-auth-actor.mjs', import.meta.url).href
);

async function phaseA(cookie, uuid) {
  console.log('\n--- FASE A: sonda TTL per-istanza (delete + 1 richiesta pinnata) ---');
  const out = {};
  for (const inst of [CRM_UAT, CRM_COMPLIANCE]) {
    const samples = [];
    for (let i = 0; i < 3; i++) {
      delKeys(uuid);
      const status = await fire(cookie, inst);
      await new Promise((rs) => setTimeout(rs, 700));
      const st = keyState(uuid);
      samples.push({ status, keys: st });
      console.log(`  A/${inst} #${i}: status ${status} — ${JSON.stringify(st)}`);
      await new Promise((rs) => setTimeout(rs, 300));
    }
    out[inst] = samples;
  }
  return out;
}

async function phaseBC(cookie, uuid, pin, totalRequests, label) {
  console.log(`\n--- FASE ${label}: ${totalRequests} richieste sequenziali pinnate su ${pin} ---`);
  delKeys(uuid);
  const startEpoch = Date.now();
  const statuses = {};
  const countProgression = [];
  for (let i = 1; i <= totalRequests; i++) {
    const s = await fire(cookie, pin);
    statuses[s] = (statuses[s] ?? 0) + 1;
    if (i % 50 === 0 || i === totalRequests) {
      const st = keyState(uuid);
      countProgression.push({ after_request: i, state: st });
      console.log(`  ${label} req ${i}: ${JSON.stringify(st)}`);
    }
  }
  const endEpoch = Date.now();
  await new Promise((rs) => setTimeout(rs, 4000));
  // harvest per container: leggo le due istanze SEPARATAMENTE (mai concatenare)
  const perContainer = {};
  for (const inst of ['crm', 'crm-compliance']) {
    const r = spawnSync('docker', ['logs', inst, '--since', new Date(startEpoch - 5000).toISOString()], { encoding: 'utf8', timeout: 30000, maxBuffer: 64 * 1024 * 1024 });
    const text = ((r.stdout ?? '') + (r.stderr ?? '')).replace(/\x1b\[[0-9;]*m/g, '');
    const ev = parseWouldBlockEvents(text).filter((e) => e.user_key === uuid);
    perContainer[inst] = {
      events: ev.length,
      first: ev.length ? new Date(Math.min(...ev.map((e) => e.epoch_ms))).toISOString() : null,
      retry_first: ev.length ? ev.find((e) => e.epoch_ms === Math.min(...ev.map((x) => x.epoch_ms)))?.retry_after_sec : null,
      retries: ev.slice(0, 12).map((e) => e.retry_after_sec),
    };
  }
  return { pin, statuses, count_progression: countProgression, elapsed_ms: endEpoch - startEpoch, per_container: perContainer, final_state: keyState(uuid) };
}

const actor = await mintEphemeralAdminActor(`harness-mech-${Math.random().toString(36).slice(2, 8)}`);
try {
  const token = await loginActor({ username: actor.username, password: actor.password });
  const cookie = `access_token=${token}`;
  const uuid = psql(`SELECT uuid FROM public.user_profiles WHERE idp_username = '${actor.username}'`);
  console.log('attore:', actor.username, 'uuid:', uuid);
  if (!uuid) throw new Error('uuid attore non risolto');

  report.phases.A = await phaseA(cookie, uuid);
  report.phases.B = await phaseBC(cookie, uuid, CRM_UAT, 310, 'B-crm-uat');
  report.phases.C = await phaseBC(cookie, uuid, CRM_COMPLIANCE, 310, 'C-crm-compliance');
} finally {
  await destroyEphemeralActor(actor.username).catch(() => {});
}
fs.writeFileSync('out/mech-probe.json', JSON.stringify(report, null, 2));
console.log('\nartifact: out/mech-probe.json');
