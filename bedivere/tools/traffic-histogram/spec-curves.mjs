/**
 * SPEC — la famiglia delle curve sotto shadow limiter configurabile (security-lane,
 * TASK 22 piano — 2026-12-28, ordine utente verbatim).
 * ITERAZIONE CORRENTE: 300 points / 300s window — ordine verbatim 2026-12-28 sera:
 * "adesso rifacciamo lo stesso identico giro, ma con 300 per 5 minuti".
 * Iterazioni chiuse: 120/60 (artefatti in out-120x60-archive/).
 *
 * ORDINE UTENTE: "il nostro nuovo rate limit sempre shadow da adesso passa da
 * 600/5 a 120/1, e vediamo rifacendo cosa succede, perche la matematica non
 * mente, ma la realta e comportamentale e non derivaizonale linearmente.
 * tu tiene la finestra di misurazione a 5 minuti e fai la stessa identica spec
 * con il solo rate limiter cambiato, nella tabella segnami anche se e stato
 * bloccato dal 429 e quando, dopo quanto tempo e quante richieste".
 *
 * DOTTRINA (frame canonico piano): la soglia e' un TRADE-OFF tra curve misurate,
 * mai un numero derivato. La famiglia degli attori:
 *
 *   BOT PURO    — velocita' macchina senza delay (shape h3). AGGIUNTO alla famiglia
 *                 in questa spec: la tabella would-block richiede tutte le curve e
 *                 il bot e' nella tabella — senza la sua corsa la colonna sarebbe
 *                 derivata, violando il divieto di derivazione. Deviazione dalla
 *                 "stessa identica spec" dichiarata all'utente, non nascosta.
 *                 NON PERDERE la shape: un giorno evolvera' in stress test —
 *                 N attori simultanei tutti bloccati dal rate limiting ma
 *                 generanti carico, per misurare quanto l'infrastruttura regge.
 *   SMART BOT   — il bot AI-era: ~1 azione/secondo, delay autoimposti. A questo
 *                 ritmo NON supera 120/60 per costruzione — se la misura conferma
 *                 l'invisibilita', e' la quantificazione empirica del perche'
 *                 serve la detection comportamentale, mai solo il muro.
 *   USER X1-X4  — l'umano realistico accelerato: think-time compressi per X,
 *                 burst bulk-export a velocita' MACCHINA mai compressi (il browser
 *                 enumera per lui). Il punto di incrocio con lo smartbot e' la
 *                 linea del trade-off.
 *
 * SHADOW = count-only ratificato: enforce=false MAI toccato. La piattaforma non
 * blocca davvero nessuno — la colonna "bloccato dal 429" e' il would-block
 * ricostruito dagli eventi nativi rate_limit_would_block (rate-limit.ts:596-606):
 * e' il limiter reale che legge la stessa config e lo stesso bucket Redis —
 * misura empirica di cosa succederebbe in enforce, MAI simulazione.
 *
 * End-user truths encoded:
 *  W1 config live 120/60 nel DB E flotta che la usa davvero (probe empirico)
 *  W2 ogni curva porta first_would_block {at_sec, after_requests} oppure null dichiarato
 *  W3 comparison artifact porta la tabella would-block completa per tutte le curve
 *  W4 il bot puro produce would-block — sanity anchor: se non lo fa, la machinery e' rotta
 *  U1 shape user esiste con scenario dichiarato nel denominator (mix azioni, think-time)
 *  U2 user X=1 produce volume realistico umano (banda sanita' 80-800 req nel scenario)
 *  U3 i moltiplicatori accelerano: volume(X1) < volume(X2) < volume(X3) < volume(X4)
 *  U4 smartbot sostiene ~1 req/s (banda 240-320 su 270s) senza pause vere
 *  U5 comparison artifact unico aggrega le curve per il trade-off analyzer futuro
 *  U6 tutte le risposte 200 (shadow passa tutto), consumo osservato, attore distrutto
 *
 * Run: bun spec-curves.mjs  (host; flotta dev viva, gateway :3001 — LUNGA, ~30min)
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { readBrickLogs, readBrickLogsAllInstances, parseWouldBlockEvents, harvestForActor } from './would-block-harvest.mjs';

let pass = 0, fail = 0;
async function check(name, fn) {
  try { await fn(); pass++; console.log(`PASS ${name}`); }
  catch (e) { fail++; console.log(`FAIL ${name} — ${String(e.message ?? e).slice(0, 280)}`); }
}

function psql(sql) {
  const r = spawnSync('docker', ['exec', '-i', 'postgres', 'psql', '-U', 'primebrick', '-d', 'primebrick', '-qAt', '-c', sql], { encoding: 'utf8', timeout: 15000 });
  return (r.stdout ?? '').trim();
}

const GATEWAY = 'http://127.0.0.1:3001';

// --- config under test: UNICA fonte nella spec — iterazione 300/5min.
// Il probe deriva il volume dal budget: fire = budget x 1.3 — sotto 120/60
// bastavano 160 richieste parallele, sotto 300/300 le stesse 160 NON superano
// e il probe fallirebbe spurio (stessa classe del race sequenziale ledgered —
// mai un volume di probe indipendente dalla config in test).
const TARGET_POINTS = 300;
const TARGET_DURATION_SEC = 300;
const PROBE_FIRE = Math.ceil(TARGET_POINTS * 1.3);
const PROBE_BATCH = 20;

// --- P0: config ensure + propagation probe (gate duro, mai misurare sotto config sbagliata)
async function ensureConfigTarget() {
  const rows = psql("SELECT key || '|' || uuid || '|' || version || '|' || value FROM system.config_entries WHERE key IN ('security_rate_limit_authed_user_points','security_rate_limit_authed_user_duration_sec') AND deleted_at IS NULL");
  const map = Object.fromEntries(rows.split('\n').filter(Boolean).map((l) => { const p = l.split('|'); return [p[0], { uuid: p[1], version: Number(p[2]), value: p[3] }]; }));
  const pts = map.security_rate_limit_authed_user_points;
  const dur = map.security_rate_limit_authed_user_duration_sec;
  if (!pts || !dur) throw new Error('righe config authed mancanti nel DB');
  if (pts.value === String(TARGET_POINTS) && dur.value === String(TARGET_DURATION_SEC)) {
    console.log(`[P0] config gia ${TARGET_POINTS}/${TARGET_DURATION_SEC} — flip non necessario`);
    return;
  }
  console.log(`[P0] flip canonico config: points ${pts.value}->${TARGET_POINTS}, duration ${dur.value}->${TARGET_DURATION_SEC} via PUT singola {entity} — write-path provata S2-B`);
  const { mintEphemeralAdminActor, loginActor, destroyEphemeralActor } = await import(
    new URL('../../../../primebrick-workspace/scripts/test-auth-actor.mjs', import.meta.url).href
  );
  const actor = await mintEphemeralAdminActor(`harness-cfg-${Math.random().toString(36).slice(2, 8)}`);
  try {
    const token = await loginActor({ username: actor.username, password: actor.password });
    const cookie = `access_token=${token}`;
    // PUT singola {entity:{...row,value}} — la write-path PROVATA della prova S2-B
    // (surface2-s2b-prova/prova.mjs:104): spread della riga completa letta via GET,
    // value come stringa. Mai bulk-update: shape non provata, respinta 400 in smoke.
    for (const [row, value] of [[pts, String(TARGET_POINTS)], [dur, String(TARGET_DURATION_SEC)]]) {
      const cur = await fetch(`${GATEWAY}/api/v1/entities/config_entry/${row.uuid}`, { headers: { cookie } });
      if (!cur.ok) throw new Error(`GET row ${cur.status}`);
      const curJson = await cur.json();
      const entity = curJson.entity ?? curJson;
      const res = await fetch(`${GATEWAY}/api/v1/entities/config_entry/${row.uuid}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ entity: { ...entity, value } }),
      });
      if (!res.ok) throw new Error(`PUT ${row.uuid} ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
  } finally {
    await destroyEphemeralActor(actor.username).catch(() => {});
  }
  const after = psql("SELECT key || '=' || value FROM system.config_entries WHERE key IN ('security_rate_limit_authed_user_points','security_rate_limit_authed_user_duration_sec') AND deleted_at IS NULL");
  if (!after.includes(`security_rate_limit_authed_user_points=${TARGET_POINTS}`) || !after.includes(`security_rate_limit_authed_user_duration_sec=${TARGET_DURATION_SEC}`)) {
    throw new Error(`flip non riuscito, DB legge: ${after}`);
  }
  console.log(`[P0] DB aggiornato ${TARGET_POINTS}/${TARGET_DURATION_SEC} — il broadcast config.changed propaga live (misurato 3s end-to-end in iter2, reconcile self-heal 5min worst case)`);
}

/** probe empirico: attore fresco a velocita' macchina — se la flotta USA la config
 *  target, gli eventi would-block appaiono nei log crm dopo la richiesta ~budget+1. */
async function propagationProbe() {
  const { mintEphemeralAdminActor, loginActor, destroyEphemeralActor } = await import(
    new URL('../../../../primebrick-workspace/scripts/test-auth-actor.mjs', import.meta.url).href
  );
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) { console.log('[P0] probe 1 senza eventi — attesa 20s per propagazione, riprovo'); await new Promise((r) => setTimeout(r, 20000)); }
    const actor = await mintEphemeralAdminActor(`harness-probe-${Math.random().toString(36).slice(2, 8)}`);
    const startedAt = new Date().toISOString();
    try {
      const token = await loginActor({ username: actor.username, password: actor.password });
      const uuid = psql(`SELECT uuid FROM public.user_profiles WHERE idp_username = '${actor.username}'`);
      const cookie = `access_token=${token}`;
      // fuoco parallelo batch 20: la raffica SEQUENZIALE sotto carico virtiofs misura
      // ~2 req/s e scivola oltre il confine dei 60s — la finestra si resetta e il probe
      // fallisce SPURIO (misurato 2026-12-28 sera: probe1 zero eventi pur con flotta live,
      // probe2 15 eventi su ~29 attesi — entrambi i sintomi dello stesso race). La finestra
      // redis conta i consume atomici, la concorrenza non falsi nulla: serve superare 120
      // dentro UN minuto, non in ordine.
      const batches = Math.ceil(PROBE_FIRE / PROBE_BATCH);
      for (let batch = 0; batch < batches; batch++) {
        const results = await Promise.all(Array.from({ length: PROBE_BATCH }, () =>
          fetch(`${GATEWAY}/svc/crm/api/v1/entities/customer/list?page_size=50&page=1`, { headers: { cookie } })
            .then((r) => r.status).catch(() => 0)
        ));
        const bad = results.filter((s) => s !== 200);
        if (bad.length) throw new Error(`probe batch ${batch}: ${bad.length} status non-200 — shadow deve passare tutto`);
      }
      await new Promise((r) => setTimeout(r, 3000)); // flush log
      const events = parseWouldBlockEvents(readBrickLogsAllInstances('crm', startedAt).text).filter((e) => e.user_key === uuid);
      if (events.length > 0) {
        console.log(`[P0] probe VERDE: ${events.length} eventi would-block per l'attore sonda — la flotta USA la config ${TARGET_POINTS}/${TARGET_DURATION_SEC} (tentativo ${attempt + 1})`);
        return true;
      }
    } finally {
      await destroyEphemeralActor(actor.username).catch(() => {});
    }
  }
  return false;
}

console.log(`--- P0: config ensure ${TARGET_POINTS}/${TARGET_DURATION_SEC} + propagation probe ---`);
await ensureConfigTarget();
const probeOk = await propagationProbe();
if (!probeOk) {
  console.log('SPEC RED (0 pass, 1 fail) — FAIL W1-config-live: la flotta non mostra would-block sotto raffica probe — config non propagata o machinery rotta: MAI misurare sotto config non verificata');
  process.exit(1);
}
console.log('PASS W1-preconfig-live (gate — il check formale chiude in coda)');

// --- le corse della famiglia: user X1..X4 + smartbot + BOT PURO --------------
function runHarness(shape, x, out, durationSec) {
  const args = ['harness.mjs', '--mode', 'authed', '--shape', shape, '--duration-sec', String(durationSec), '--out', out];
  if (x) args.push('--x', String(x));
  // retry x2: spawnSync su Windows flaka con ETIMEDOUT sotto carico (misurato
  // 2026-12-28, corsa X4 mai partita) — il retry e' sulla SPAWN, mai sulla misura.
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      execFileSync('bun', args, {
        encoding: 'utf8', timeout: 420000, stdio: ['ignore', 'pipe', 'pipe'],
        // redis e' pubblicato su loopback host (docker port redis: 6379->127.0.0.1) —
        // il nome container NON risolve sull'host dalla migrazione naked-names
        // (prime-infra 2026-12-28): ENOTFOUND misurato al primo run TASK 22.
        env: { ...process.env, HARNESS_REDIS_HOST: process.env.HARNESS_REDIS_HOST ?? '127.0.0.1' },
      });
      return JSON.parse(fs.readFileSync(out, 'utf8'));
    } catch (e) { lastErr = e; if (!String(e?.code ?? '').includes('ETIMEDOUT')) throw e; }
  }
  throw lastErr;
}

/** harvest empirico post-corsa: docker logs crm filtrati per user_key attore —
 *  il primo evento e' il primo would-block, il conteggio richieste viene dalla
 *  timeline della corsa stessa. MAI aritmetica derivata. */
function attachWouldBlock(art) {
  if (!art?.actor_uuid || !art?.burst_started_at) { art.would_block = null; art.would_block_error = 'artifact senza actor_uuid/burst_started_at — harness non aggiornato'; return art; }
  const since = new Date(art.burst_started_epoch_ms - 5000).toISOString();
  const events = parseWouldBlockEvents(readBrickLogsAllInstances('crm', since).text);
  art.would_block = harvestForActor({
    events,
    actorUuid: art.actor_uuid,
    timeline: art.burst_report?.request_timeline ?? [],
    burstEpochStart: art.burst_started_epoch_ms,
  });
  return art;
}

const runs = {};
console.log('--- user X1 (umano realistico, ~4min) ---');
runs.user_x1 = attachWouldBlock(runHarness('user', 1, 'out/curve-user-x1.json', 240));
console.log('--- user X2 ---');
runs.user_x2 = attachWouldBlock(runHarness('user', 2, 'out/curve-user-x2.json', 240));
console.log('--- user X3 ---');
runs.user_x3 = attachWouldBlock(runHarness('user', 3, 'out/curve-user-x3.json', 240));
console.log('--- user X4 ---');
runs.user_x4 = attachWouldBlock(runHarness('user', 4, 'out/curve-user-x4.json', 240));
console.log('--- smartbot (~1 req/s, 4.5min) ---');
runs.smartbot = attachWouldBlock(runHarness('smartbot', null, 'out/curve-smartbot.json', 270));
console.log('--- bot puro (h3 velocita macchina, 4.5min) ---');
runs.bot_puro = attachWouldBlock(runHarness('h3', null, 'out/curve-bot-puro.json', 270));

// persistenza would-block negli artifact di corsa (la tabella vive nel comparison)
for (const [name, art] of Object.entries(runs)) {
  const path = { user_x1: 'out/curve-user-x1.json', user_x2: 'out/curve-user-x2.json', user_x3: 'out/curve-user-x3.json', user_x4: 'out/curve-user-x4.json', smartbot: 'out/curve-smartbot.json', bot_puro: 'out/curve-bot-puro.json' }[name];
  fs.writeFileSync(path, JSON.stringify(art, null, 2));
}

// --- i check -----------------------------------------------------------------
await check('W1-config-live-target', async () => {
  const rows = psql("SELECT key || '=' || value FROM system.config_entries WHERE key IN ('security_rate_limit_authed_user_points','security_rate_limit_authed_user_duration_sec','security_rate_limit_authed_enforce') AND deleted_at IS NULL");
  assert.ok(rows.includes(`security_rate_limit_authed_user_points=${TARGET_POINTS}`), `points: ${rows}`);
  assert.ok(rows.includes(`security_rate_limit_authed_user_duration_sec=${TARGET_DURATION_SEC}`), `duration: ${rows}`);
  assert.ok(rows.includes('security_rate_limit_authed_enforce=false'), `enforce DEVE restare shadow: ${rows}`);
  assert.ok(probeOk, 'probe propagazione senza eventi — la flotta non usa la config');
});

await check('W2-first-would-block-data-integrity', async () => {
  for (const [name, art] of Object.entries(runs)) {
    assert.ok(!art.would_block_error, `${name}: ${art.would_block_error}`);
    assert.ok('would_block' in art, `${name}: campo would_block assente`);
    const wb = art.would_block;
    if (wb === null) continue; // assenza dichiarata — evidenza anch'essa
    assert.ok(wb.at_sec > 0 && wb.at_sec <= art.duration_sec + 5, `${name}: at_sec fuori corsa: ${wb.at_sec}`);
    assert.ok(wb.after_requests >= 1 && wb.after_requests <= (art.burst_report?.requests_sent ?? 0), `${name}: after_requests incoerente: ${wb.after_requests} su ${art.burst_report?.requests_sent}`);
    assert.ok((wb.total_would_block_events ?? 0) >= 1, `${name}: total events incoerente`);
  }
});

await check('W4-bot-puro-would-blocks-sanity-anchor', async () => {
  assert.ok(runs.bot_puro.would_block !== null, `bot puro SENZA would-block sotto ${TARGET_POINTS}/${TARGET_DURATION_SEC} — machinery rotta o misura falsa, mai un risultato`);
  assert.ok(runs.bot_puro.would_block.after_requests <= 200, `bot puro would-block troppo tardi per un attore a velocita' macchina: dopo ${runs.bot_puro.would_block.after_requests} richieste`);
});

await check('U1-user-shape-declared-scenario', async () => {
  const d = runs.user_x1.denominator ?? {};
  assert.ok((d.traffic_type ?? '').includes('user'), `traffic_type: ${d.traffic_type}`);
  assert.ok(runs.user_x1.burst_report?.scenario, 'scenario dettagliato assente nel report');
  assert.ok((runs.user_x1.burst_report?.think_time_model ?? null), 'modello think-time non dichiarato');
});

await check('U2-user-x1-realistic-volume', async () => {
  const n = runs.user_x1.burst_report?.responses_observed ?? 0;
  assert.ok(n >= 80 && n <= 800, `volume X1 fuori banda umana realistica (80-800 — enumerazione 10k costa 100 req al cap wire 100, due burst per finestra sono il caso pesante realistico): ${n}`);
});

await check('U3-multipliers-accelerate', async () => {
  const v = [1, 2, 3, 4].map((x) => runs[`user_x${x}`].burst_report?.requests_sent ?? 0);
  assert.ok(v[0] < v[1] && v[1] < v[2] && v[2] < v[3], `non monotono: X1=${v[0]} X2=${v[1]} X3=${v[2]} X4=${v[3]}`);
});

await check('U4-smartbot-sustained-rate', async () => {
  const n = runs.smartbot.burst_report?.responses_observed ?? 0;
  assert.ok(n >= 240 && n <= 320, `smartbot fuori banda ~1/s su 270s (240-320): ${n}`);
  assert.equal(runs.smartbot.burst_report?.shape, 'smartbot-human-mimic', `shape: ${runs.smartbot.burst_report?.shape}`);
});

console.log('--- aggregazione comparison ---');
try { execFileSync('bun', ['compare.mjs'], { encoding: 'utf8', timeout: 15000 }); } catch { /* U5/W3 falliranno onesti */ }

await check('U5-comparison-artifact', async () => {
  assert.ok(fs.existsSync('out/curves-comparison.json'), 'comparison artifact assente — aggregatore non implementato');
  const c = JSON.parse(fs.readFileSync('out/curves-comparison.json', 'utf8'));
  for (const key of ['bot_sequential_reference', 'smartbot', 'user_x1', 'user_x2', 'user_x3', 'user_x4']) {
    assert.ok(c.curves?.[key], `curva mancante nel comparison: ${key}`);
  }
  assert.ok(c.enforcement_window_normalization, 'normalizzazione alla finestra enforcement assente');
});

await check('W3-comparison-would-block-table', async () => {
  const c = JSON.parse(fs.readFileSync('out/curves-comparison.json', 'utf8'));
  assert.ok(c.would_block_semantics, 'semantica would-block non dichiarata nel comparison');
  for (const key of ['bot_sequential_reference', 'smartbot', 'user_x1', 'user_x2', 'user_x3', 'user_x4']) {
    const curve = c.curves?.[key];
    assert.ok(curve && 'would_block' in curve, `${key}: colonna would_block assente nella tabella — la domanda utente resta senza risposta`);
    if (curve.would_block !== null) {
      assert.ok(typeof curve.would_block.at_sec === 'number' && typeof curve.would_block.after_requests === 'number', `${key}: would-block senza tempo/conteggio — la tabella non risponde "quando e dopo quante richieste"`);
    }
  }
});

await check('U6-clean-runs', async () => {
  for (const [name, art] of Object.entries(runs)) {
    assert.equal(art.cleanup?.actor_destroyed, true, `${name}: attore non distrutto`);
    const errors = art.burst_report?.errors ?? 1;
    assert.equal(errors, 0, `${name}: ${errors} errori trasporto`);
    assert.ok((art.totals?.consumption_events_observed ?? 0) > 0, `${name}: zero consumo osservato`);
  }
});

console.log(`\n${fail === 0 ? 'SPEC GREEN' : 'SPEC RED'} (${pass} pass, ${fail} fail)`);
process.exit(fail === 0 ? 0 : 1);
