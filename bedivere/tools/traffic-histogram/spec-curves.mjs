/**
 * SPEC — la famiglia delle tre curve (security-lane, 2026-12-28, frame canonico piano).
 *
 * DOTTRINA (frame canonico security-rate-limit-baseline-thresholds.md, verbatim utente):
 * la soglia e' un TRADE-OFF tra curve misurate, mai un numero derivato da una sola.
 * La famiglia degli attori:
 *
 *   BOT PURO    — velocita' macchina senza delay: l'arnese esistente (shape h3/waves).
 *                 GIA' MISURATO (~4400 req/finestra sequential). NON PERDERLO: un giorno
 *                 evolvera' in stress test — N attori simultanei tutti bloccati dal rate
 *                 limiting ma generanti carico nel frattempo, per misurare quanto
 *                 l'infrastruttura regge. Questo commento e' la memoria di quella evoluzione.
 *   SMART BOT   — il bot AI-era che si crede umano: ritmo sostenuto ~1 azione/secondo,
 *                 delay autoimposti per passare sotto le soglie semplici. Non possiamo
 *                 proteggerci del tutto — lo misuriamo per mitigare il piu' possibile.
 *   USER        — l'umano realistico: azioni con think-time, pause di lettura, e dentro
 *                 il flusso i micro-burst macchina che il BROWSER genera per lui (bulk
 *                 export = enumerazione a velocita' macchina anche per l'utente paziente).
 *                 Lo stesso scenario accelerato per X=1,2,3,4 trova il punto in cui
 *                 l'utente veloce diventa indistinguibile dallo smart bot — la linea del
 *                 trade-off.
 *
 * End-user truths encoded:
 *  U1 shape user esiste con scenario dichiarato nel denominator (mix azioni, think-time)
 *  U2 user X=1 produce volume realistico umano (banda sanita' 15-150 req nel scenario)
 *  U3 i moltiplicatori accelerano: volume(X1) < volume(X2) < volume(X3) < volume(X4)
 *  U4 smartbot sostiene ~1 req/s (banda 240-320 su 270s) senza pause vere
 *  U5 comparison artifact unico aggrega le curve per il trade-off analyzer futuro
 *  U6 tutte le risposte 200, consumo osservato, attore distrutto in ogni corsa
 *
 * Run: bun spec-curves.mjs  (host; flotta dev viva, gateway :3001 — LUNGA, ~15min)
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

let pass = 0, fail = 0;
async function check(name, fn) {
  try { await fn(); pass++; console.log(`PASS ${name}`); }
  catch (e) { fail++; console.log(`FAIL ${name} — ${String(e.message ?? e).slice(0, 280)}`); }
}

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
        env: { ...process.env },
      });
      return JSON.parse(fs.readFileSync(out, 'utf8'));
    } catch (e) { lastErr = e; if (!String(e?.code ?? '').includes('ETIMEDOUT')) throw e; }
  }
  throw lastErr;
}

// --- le corse della famiglia: user X1..X4 + smartbot -------------------------
// durata scenario user X1 ~240s; i moltiplicatori comprimono i think-time,
// quindi le corse accelerate sono piu' corte per costruzione dello stesso contenuto.
const runs = {};
console.log('--- user X1 (umano realistico, ~4min) ---');
runs.user_x1 = runHarness('user', 1, 'out/curve-user-x1.json', 240);
console.log('--- user X2 ---');
runs.user_x2 = runHarness('user', 2, 'out/curve-user-x2.json', 240);
console.log('--- user X3 ---');
runs.user_x3 = runHarness('user', 3, 'out/curve-user-x3.json', 240);
console.log('--- user X4 ---');
runs.user_x4 = runHarness('user', 4, 'out/curve-user-x4.json', 240);
console.log('--- smartbot (~1 req/s, 4.5min) ---');
runs.smartbot = runHarness('smartbot', null, 'out/curve-smartbot.json', 270);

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
try { execFileSync('bun', ['compare.mjs'], { encoding: 'utf8', timeout: 15000 }); } catch { /* U5 fallira' onesto */ }

await check('U5-comparison-artifact', async () => {
  assert.ok(fs.existsSync('out/curves-comparison.json'), 'comparison artifact assente — aggregatore non implementato');
  const c = JSON.parse(fs.readFileSync('out/curves-comparison.json', 'utf8'));
  for (const key of ['bot_sequential_reference', 'smartbot', 'user_x1', 'user_x2', 'user_x3', 'user_x4']) {
    assert.ok(c.curves?.[key], `curva mancante nel comparison: ${key}`);
  }
  assert.ok(c.enforcement_window_normalization, 'normalizzazione alla finestra enforcement assente');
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
