/**
 * propagation-lag-probe — misura end-to-end del ritardo di propagazione config.
 *
 * TASK 22 (security-lane): quanto tempo passa tra la scrittura canonica di una
 * config rate-limit e il momento in cui il brick crm la APPLICA davvero?
 * Discriminante chiave: se il lag e' pochi secondi il fast-path broadcast
 * config.changed funziona; se ~5 minuti il broadcast e' perso e solo il
 * reconcile self-heal (cadence 5min healthy) guarisce — esattamente la
 * distinzione che serve per l'insight report.
 *
 * Metodo (mai perturbante oltre il necessario):
 *   1. un solo attore admin effimero, riusato per tutti i campioni
 *   2. T0 = timestamp scrittura: flip duration_sec 60→55 via PUT canonica {entity}
 *   3. ogni 20s: delete della chiave bucket redis dell'attore + 1 consume →
 *      la chiave fresca nasce con TTL=finestra in uso IN QUEL MOMENTO:
 *      TTL~59 = config vecchia ancora attiva, TTL~54 = config nuova applicata
 *   4. lag = primo campione con TTL~54 meno T0 — poi restore 55→60 e seconda
 *      misura del lag in direzione opposta (due campioni dello stesso canale)
 *
 * Run: bun propagation-lag-probe.mjs  (host; flotta dev viva — MAI durante la
 * spec curve: il flip duration cambierebbe la config sotto misura)
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const GATEWAY = 'http://127.0.0.1:3001';
function psql(sql) {
  const r = spawnSync('docker', ['exec', '-i', 'postgres', 'psql', '-U', 'primebrick', '-d', 'primebrick', '-qAt', '-c', sql], { encoding: 'utf8', timeout: 15000 });
  return (r.stdout ?? '').trim();
}
function redis(...args) {
  const r = spawnSync('docker', ['exec', 'redis', 'redis-cli', ...args.map(String)], { encoding: 'utf8', timeout: 10000 });
  return (r.stdout ?? '').trim();
}

async function flipDuration(actorCookie, uuidRow, newValue) {
  const cur = await fetch(`${GATEWAY}/api/v1/entities/config_entry/${uuidRow}`, { headers: { cookie: actorCookie } });
  const curJson = await cur.json();
  const entity = curJson.entity ?? curJson;
  const res = await fetch(`${GATEWAY}/api/v1/entities/config_entry/${uuidRow}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', cookie: actorCookie },
    body: JSON.stringify({ entity: { ...entity, value: String(newValue) } }),
  });
  if (!res.ok) throw new Error(`PUT duration=${newValue}: ${res.status}`);
  return Date.now();
}

async function measureLag({ cookie, uuid, writeEpoch, label, expectOld, expectNew, detect, samples }) {
  const keyPattern = `primebrick:security_rate_limit:class:authed:${uuid}`;
  for (let elapsed = 0; elapsed <= 480; elapsed += 20) {
    // delete + 1 consume: la chiave rinasce con la config attiva ORA
    redis('DEL', ...(redis('--scan', '--pattern', `${keyPattern}*`).split('\n').filter(Boolean)));
    const r = await fetch(`${GATEWAY}/svc/crm/api/v1/entities/customer/list?page_size=50&page=1`, { headers: { cookie } });
    if (r.status !== 200) { console.log(`  [${label}] t+${elapsed}s: status ${r.status} — salto campione`); await new Promise((rs) => setTimeout(rs, 20000)); continue; }
    await new Promise((rs) => setTimeout(rs, 800));
    const key = redis('--scan', '--pattern', `${keyPattern}*`).split('\n').filter(Boolean)[0];
    if (!key) { console.log(`  [${label}] t+${elapsed}s: chiave assente`); await new Promise((rs) => setTimeout(rs, 19200)); continue; }
    const ttl = Number(redis('TTL', key));
    const off = Math.round((Date.now() - writeEpoch) / 1000);
    samples.push({ label, elapsed_sec: off, ttl });
    console.log(`  [${label}] t+${off}s: TTL=${ttl}s (vecchia ~${expectOld}, nuova ~${expectNew})`);
    if (detect(ttl)) {
      return { lag_sec: off, samples };
    }
    await new Promise((rs) => setTimeout(rs, 19200));
  }
  return { lag_sec: null, samples, timeout: true };
}

const samples = [];
const report = { generated_at: new Date().toISOString(), semantics: 'lag end-to-end write-path canonica → applicazione nel brick crm, misurato via TTL chiave bucket fresca (delete+consume ogni 20s). TTL~finestra attiva in quel momento — il brick dichiara la config che sta usando col suo stesso comportamento', flips: [] };

const { mintEphemeralAdminActor, loginActor, destroyEphemeralActor } = await import(
  new URL('../../../../primebrick-workspace/scripts/test-auth-actor.mjs', import.meta.url).href
);
console.log('mint attore probe propagazione...');
const actor = await mintEphemeralAdminActor(`harness-plag-${Math.random().toString(36).slice(2, 8)}`);
try {
  const token = await loginActor({ username: actor.username, password: actor.password });
  const cookie = `access_token=${token}`;
  const uuid = psql(`SELECT uuid FROM public.user_profiles WHERE idp_username = '${actor.username}'`);
  const rowUuid = psql("SELECT uuid FROM system.config_entries WHERE key='security_rate_limit_authed_user_duration_sec' AND deleted_at IS NULL");

  console.log('--- flip 1: duration 60 → 55, misura lag ---');
  const t0a = await flipDuration(cookie, rowUuid, 55);
  // detection per prossimita': TTL fresco = expectNew - ~1s (lettura ~0.8-1.5s dopo la
  // creazione). flip in discesa: ttl <= 55.5; flip in salita: ttl > 55.5 — mid-point split,
  // la distanza 5s tra le due finestre rende la separazione non ambigua.
  const r1 = await measureLag({ cookie, uuid, writeEpoch: t0a, label: 'flip-60-to-55', expectOld: 60, expectNew: 55, detect: (ttl) => ttl <= 55.5, samples });
  report.flips.push({ direction: '60→55', lag_sec: r1.lag_sec, timeout: r1.timeout ?? false });

  console.log('--- flip 2: restore 55 → 60, seconda misura lag ---');
  const t0b = await flipDuration(cookie, rowUuid, 60);
  const r2 = await measureLag({ cookie, uuid, writeEpoch: t0b, label: 'flip-55-to-60', expectOld: 55, expectNew: 60, detect: (ttl) => ttl > 55.5, samples });
  report.flips.push({ direction: '55→60', lag_sec: r2.lag_sec, timeout: r2.timeout ?? false });

  const finalVal = psql("SELECT value FROM system.config_entries WHERE key='security_rate_limit_authed_user_duration_sec' AND deleted_at IS NULL");
  report.final_db_value = finalVal;
  report.restored = finalVal === '60';
  report.samples = samples;
  report.verdict = r1.lag_sec !== null && r1.lag_sec < 120
    ? 'fast-path broadcast VIVO — propagazione in secondi'
    : 'broadcast perso o assente — solo reconcile self-heal (cadence 5min) guarisce: propagazione in minuti';
} finally {
  await destroyEphemeralActor(actor.username).catch(() => {});
}
fs.writeFileSync('out/propagation-lag.json', JSON.stringify(report, null, 2));
console.log(`\nVERDETTO: ${report.verdict}`);
console.log(`lag flip1: ${report.flips[0]?.lag_sec ?? 'timeout'}s — lag flip2: ${report.flips[1]?.lag_sec ?? 'timeout'}s — restore db: ${report.restored}`);
console.log('artifact: out/propagation-lag.json');
