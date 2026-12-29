/**
 * spec-config-propagation — TASK 25 security-lane: il contratto end-user della
 * propagazione config dopo il fix A+D (ratifica utente 2026-12-29).
 *
 * IL CONTRATTO END-USER: dopo che un admin scrive una configurazione, la flotta
 * la applica in POCHI SECONDI — mai minuti — e nessun brick regredisce mai a una
 * configurazione piu' vecchia di quella che sta gia' applicando. Il brick dichiara
 * la config che sta usando col proprio comportamento osservabile: il TTL della
 * chiave bucket fresca di un attore di misura rivela la finestra attiva in quel
 * momento (TTL ~290 = finestra 290 applicata, TTL ~300 = finestra 300 applicata).
 *
 * Misura PINNATA sul brick di lane crm-security (x-pb-instance-pin) — il brick
 * che esegue il codice della lane: la spec misura il comportamento del sistema
 * riparato, in una flotta MISTA reale dove la lotteria config.get tra lancelot
 * divergenti esiste davvero (lancelot uat + lancelot-drivex + lancelot-security).
 * Se la convergenza e' in secondi anche qui, il design regge il caso peggiore.
 *
 * Oracle:
 *   1. flip duration 300->290 via write-path canonica (PUT entity)
 *   2. convergenza pinnata entro 25s (target design: secondi, mai minuti)
 *   3. restore 290->300 — stessa soglia
 *   4. ZERO regressioni: dopo la prima applicazione della nuova finestra,
 *      nessun campione successivo torna alla finestra vecchia
 *
 * RED atteso pre-fix: convergenza in minuti (misurato 458-598s nell'esperimento
 * controllato) o timeout; regressioni possibili per serve stantio.
 *
 * Run: bun spec-config-propagation.mjs — richiede crm-security e lancelot-security
 * in esecuzione (dev-stack lane crm security / dev-stack lane lancelot security).
 * MAI durante la spec curve: il flip duration muta la config canonica (ripristinata
 * in finally — il valore canonico 300 e' preservato anche a crash).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const GATEWAY = 'http://127.0.0.1:3001';
const BRICK_PIN = 'crm-security';
const WINDOW_OLD = 300;
const WINDOW_NEW = 290;
const CONVERGENCE_BUDGET_SEC = 25;
const SAMPLE_EVERY_MS = 2000;

function psql(sql) {
  const r = spawnSync('docker', ['exec', '-i', 'postgres', 'psql', '-U', 'primebrick', '-d', 'primebrick', '-qAt', '-c', sql], { encoding: 'utf8', timeout: 15000 });
  return (r.stdout ?? '').trim();
}
function redis(...args) {
  const r = spawnSync('docker', ['exec', 'redis', 'redis-cli', ...args.map(String)], { encoding: 'utf8', timeout: 10000 });
  return (r.stdout ?? '').trim();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ok ${passed + failed}. ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function probeOnce(cookie, keyPattern) {
  redis('DEL', ...(redis('--scan', '--pattern', `${keyPattern}*`).split('\n').filter(Boolean)));
  const r = await fetch(`${GATEWAY}/svc/crm/api/v1/entities/customer/list?page_size=50&page=1`, {
    headers: { cookie, 'x-pb-instance-pin': BRICK_PIN },
  });
  if (r.status !== 200) return { status: r.status, ttl: null };
  await sleep(700);
  const key = redis('--scan', '--pattern', `${keyPattern}*`).split('\n').filter(Boolean)[0];
  if (!key) return { status: 200, ttl: null };
  return { status: 200, ttl: Number(redis('TTL', key)) };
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

/** Misura una direzione del flip: convergenza + regressione post-convergenza. */
async function measureDirection({ cookie, keyPattern, writeEpoch, label, detectNew, detectOld, samples }) {
  const deadline = writeEpoch + CONVERGENCE_BUDGET_SEC * 1000;
  let convergedAt = null;
  let regression = false;
  // la finestra di osservazione si estende oltre la convergenza: la regressione
  // (serve stantio che riporta il brick indietro) si manifesta DOPO — osserviamo
  // fino a convergenza+12s per vederla se esiste; senza convergenza la misura
  // si arrende a deadline+10s e la spec resta rossa sul primo oracle.
  while (true) {
    const p = await probeOnce(cookie, keyPattern);
    const off = (Date.now() - writeEpoch) / 1000;
    if (p.ttl !== null) {
      samples.push({ label, t: Math.round(off * 10) / 10, ttl: p.ttl });
      if (convergedAt === null && detectNew(p.ttl)) {
        convergedAt = Date.now();
        console.log(`  [${label}] convergenza a t+${off.toFixed(1)}s (TTL=${p.ttl})`);
      } else if (convergedAt !== null && detectOld(p.ttl)) {
        regression = true;
        console.log(`  [${label}] REGRESSIONE a t+${off.toFixed(1)}s (TTL=${p.ttl} tornato alla finestra vecchia)`);
      }
    }
    if (convergedAt !== null && Date.now() >= convergedAt + 12_000) break;
    if (convergedAt === null && Date.now() >= deadline + 10_000) break;
    await sleep(SAMPLE_EVERY_MS);
  }
  return {
    converged: convergedAt !== null,
    lag_sec: convergedAt !== null ? Math.round((convergedAt - writeEpoch) / 100) / 10 : null,
    regression,
  };
}

const samples = [];
console.log('=== spec propagazione config — contratto end-user (TASK 25) ===');

// preflight: i container di lane devono esistere — la spec misura il codice lane.
const laneContainers = spawnSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' }).stdout ?? '';
check('preflight: crm-security in esecuzione (dev-stack lane crm security)', laneContainers.split('\n').includes('crm-security'));
check('preflight: lancelot-security in esecuzione (dev-stack lane lancelot security)', laneContainers.split('\n').includes('lancelot-security'));
if (failed) {
  console.log('\nambiente assente — la spec non puo misurare senza i brick di lane');
  process.exit(1);
}

const { mintEphemeralAdminActor, loginActor, destroyEphemeralActor } = await import(
  new URL('../../../../primebrick-workspace/scripts/test-auth-actor.mjs', import.meta.url).href
);
const actor = await mintEphemeralAdminActor(`spec-propag-${Math.random().toString(36).slice(2, 8)}`);
let r1 = null, r2 = null;
try {
  const token = await loginActor({ username: actor.username, password: actor.password });
  const cookie = `access_token=${token}`;
  const uuid = psql(`SELECT uuid FROM public.user_profiles WHERE idp_username = '${actor.username}'`);
  const keyPattern = `primebrick:security_rate_limit:class:authed:${uuid}`;
  const rowUuid = psql("SELECT uuid FROM system.config_entries WHERE key='security_rate_limit_authed_user_duration_sec' AND deleted_at IS NULL");

  console.log(`--- flip 1: duration ${WINDOW_OLD} -> ${WINDOW_NEW} (write-path canonica) ---`);
  const t0a = await flipDuration(cookie, rowUuid, WINDOW_NEW);
  r1 = await measureDirection({
    cookie, keyPattern, writeEpoch: t0a, label: `flip-${WINDOW_OLD}-${WINDOW_NEW}`,
    detectNew: (ttl) => ttl <= (WINDOW_OLD + WINDOW_NEW) / 2,
    detectOld: (ttl) => ttl > (WINDOW_OLD + WINDOW_NEW) / 2,
    samples,
  });

  console.log(`--- flip 2: restore ${WINDOW_NEW} -> ${WINDOW_OLD} ---`);
  const t0b = await flipDuration(cookie, rowUuid, WINDOW_OLD);
  r2 = await measureDirection({
    cookie, keyPattern, writeEpoch: t0b, label: `flip-${WINDOW_NEW}-${WINDOW_OLD}`,
    detectNew: (ttl) => ttl > (WINDOW_OLD + WINDOW_NEW) / 2,
    detectOld: (ttl) => ttl <= (WINDOW_OLD + WINDOW_NEW) / 2,
    samples,
  });
} finally {
  // il valore canonico si ripristina SEMPRE — anche a crash della misura
  try {
    const rowUuid = psql("SELECT uuid FROM system.config_entries WHERE key='security_rate_limit_authed_user_duration_sec' AND deleted_at IS NULL");
    const cur = psql("SELECT value FROM system.config_entries WHERE key='security_rate_limit_authed_user_duration_sec' AND deleted_at IS NULL");
    if (cur !== String(WINDOW_OLD) && rowUuid) {
      const token2 = await loginActor({ username: actor.username, password: actor.password }).catch(() => null);
      if (token2) await flipDuration(`access_token=${token2}`, rowUuid, WINDOW_OLD).catch(() => {});
    }
  } catch { /* best-effort */ }
  await destroyEphemeralActor(actor.username).catch(() => {});
}

console.log('--- oracle end-user ---');
check(`flip ${WINDOW_OLD}->${WINDOW_NEW}: convergenza entro ${CONVERGENCE_BUDGET_SEC}s`, r1?.converged && r1.lag_sec <= CONVERGENCE_BUDGET_SEC,
  r1?.converged ? `lag ${r1.lag_sec}s` : 'mai convergente nella finestra di osservazione (minuti, non secondi)');
check(`flip ${WINDOW_OLD}->${WINDOW_NEW}: zero regressioni post-convergenza`, r1?.converged && !r1.regression);
// non-vacuita' della gamba restore: la misura del ritorno e' genuina solo se
// il flip ha davvero mosso il brick alla finestra nuova — altrimenti il brick
// era gia' alla finestra vecchia e la "convergenza" non prova nulla (firma
// osservata nel RED pre-fix: restore 3.2s vacuo con flip mai convergente).
check(`restore ${WINDOW_NEW}->${WINDOW_OLD}: convergenza entro ${CONVERGENCE_BUDGET_SEC}s`, r1?.converged && r2?.converged && r2.lag_sec <= CONVERGENCE_BUDGET_SEC,
  !r1?.converged ? 'non misurabile — flip mai convergente (vacua)' : r2?.converged ? `lag ${r2.lag_sec}s` : 'mai convergente nella finestra di osservazione');
check(`restore ${WINDOW_NEW}->${WINDOW_OLD}: zero regressioni post-convergenza`, r1?.converged && r2?.converged && !r2.regression);

const finalVal = psql("SELECT value FROM system.config_entries WHERE key='security_rate_limit_authed_user_duration_sec' AND deleted_at IS NULL");
check(`valore canonico ripristinato nel DB (${WINDOW_OLD})`, finalVal === String(WINDOW_OLD), `trovato ${finalVal}`);

fs.writeFileSync('out/spec-config-propagation.json', JSON.stringify({
  generated_at: new Date().toISOString(),
  flip: { converged: r1?.converged, lag_sec: r1?.lag_sec, regression: r1?.regression },
  restore: { converged: r2?.converged, lag_sec: r2?.lag_sec, regression: r2?.regression },
  samples,
}, null, 2));

console.log(`\n=== esito: ${passed} ok, ${failed} falliti ===`);
if (failed) { for (const f of failures) console.log(`  FAIL — ${f}`); process.exit(1); }
console.log('propagazione config in secondi con zero regressioni: PROVATO');
