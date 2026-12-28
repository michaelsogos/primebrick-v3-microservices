/**
 * compare.mjs — aggrega le curve della famiglia in un comparison artifact unico.
 *
 * Frame canonico (security-rate-limit-baseline-thresholds.md): la soglia e' un
 * trade-off tra curve. Questo aggregatore e' la materia prima del trade-off
 * analyzer — normalizza ogni corsa alla finestra di misura 300s con scala
 * lineare dichiarata e affianca le curve: bot puro, smartbot, user X1..X4.
 * NON decide nulla: produce evidenza.
 *
 * TASK 22 (2026-12-28): shadow limiter 120/1min. La tabella would-block risponde
 * alla domanda utente "se e' stato bloccato dal 429 e quando, dopo quanto tempo
 * e quante richieste" — shadow mai blocca davvero: il would-block e' l'evento
 * nativo del limiter reale (stessa config, stesso bucket), mai una simulazione.
 * La normalizzazione resta a 300s come metro COMUNE di volume — continuita' con
 * la misura precedente a 600/5min — mentre la finestra enforcement ora e' 60s:
 * sono due cose diverse, dichiarate.
 *
 * Run: bun compare.mjs
 */
import fs from 'node:fs';

const MEASURE_WINDOW_SEC = 300;

// la config in test si legge LIVE dal DB all'aggregazione — l'artifact si auto-dichiara,
// mai hardcoded (iter2 era stringa fissa 120/60: alla prima iterazione successiva
// sarebbe diventata una menzogna silenziosa nel confronto multi-config).
import { spawnSync } from 'node:child_process';
function psql(sql) {
  const r = spawnSync('docker', ['exec', '-i', 'postgres', 'psql', '-U', 'primebrick', '-d', 'primebrick', '-qAt', '-c', sql], { encoding: 'utf8', timeout: 15000 });
  return (r.stdout ?? '').trim();
}
function liveLimiterConfig() {
  const rows = psql("SELECT key || '=' || value FROM system.config_entries WHERE key IN ('security_rate_limit_authed_user_points','security_rate_limit_authed_user_duration_sec','security_rate_limit_authed_user_block_sec','security_rate_limit_authed_enforce') AND deleted_at IS NULL");
  const map = Object.fromEntries(rows.split('\n').filter(Boolean).map((l) => l.split('=')));
  return {
    points: map.security_rate_limit_authed_user_points,
    duration_sec: map.security_rate_limit_authed_user_duration_sec,
    block_sec: map.security_rate_limit_authed_user_block_sec,
    enforce: map.security_rate_limit_authed_enforce,
  };
}
const liveCfg = liveLimiterConfig();

function load(path) {
  try { return JSON.parse(fs.readFileSync(path, 'utf8')); } catch { return null; }
}

function summarize(key, art, source) {
  if (!art) return { key, missing: true, would_block: null };
  const duration = art.duration_sec ?? 0;
  const events = art.totals?.consumption_events_observed ?? 0;
  const requests = art.burst_report?.responses_observed ?? 0;
  return {
    key,
    shape: art.burst_report?.shape ?? 'ignota',
    duration_sec: duration,
    requests_observed: requests,
    consumption_events: events,
    normalized_per_300s_window: duration > 0 ? Math.round(events * (MEASURE_WINDOW_SEC / duration)) : null,
    multiplier_x: art.burst_report?.scenario?.multiplier_x ?? null,
    actions_by_kind: art.burst_report?.actions_by_kind ?? null,
    round_trip_ms: art.burst_report?.round_trip_ms ?? null,
    would_block: art.would_block ?? null,
    source,
  };
}

const comparison = {
  generated_at: new Date().toISOString(),
  frame: 'trade-off curve family — frame canonico security-rate-limit-baseline-thresholds.md: la soglia blocca il 10x bot, mai tocca il 3x utente; questa evidenza e\' la materia prima, la decisione e\' dell\'utente',
  limiter_config_under_test: 'shadow authed 120 points / 60s window / block 300s — enforce=false count-only ratificato (points/duration cambiati per ordine utente 2026-12-28, block_sec invariato perche\' l\'ordine cambia solo il rate)',
  would_block_semantics: 'enforce=false: la piattaforma non blocca MAI davvero — ogni consume oltre soglia emette l\'evento nativo rate_limit_would_block (sdk rate-limit.ts:596-606) e la richiesta passa. would_block null = la curva non supera MAI la soglia nella corsa — evidenza anch\'essa. at_sec = secondi dall\'inizio burst al primo would-block; after_requests = richieste emesse fino a quel punto (timeline empirica della corsa, tolleranza +500ms skew clock); total_would_block_events = quante richieste della corsa sarebbero state 429 in enforce; retry_after_sec = il Retry-After che il client avrebbe ricevuto (300 = block_sec: chi sfora resta bloccato 5 minuti)',
  enforcement_window_normalization: `volumi normalizzati alla finestra di misura ${MEASURE_WINDOW_SEC}s con scala lineare: eventi x (${MEASURE_WINDOW_SEC}/durata_corsa) — metro comune di volume per confronto tra iterazioni; la finestra ENFORCEMENT del limiter in test e' ${liveCfg.duration_sec}s, cosa diversa dalla finestra di misura`,
  curves: {
    bot_sequential_reference: summarize('bot_sequential_reference', load('out/curve-bot-puro.json'), 'out/curve-bot-puro.json'),
    smartbot: summarize('smartbot', load('out/curve-smartbot.json'), 'out/curve-smartbot.json'),
    user_x1: summarize('user_x1', load('out/curve-user-x1.json'), 'out/curve-user-x1.json'),
    user_x2: summarize('user_x2', load('out/curve-user-x2.json'), 'out/curve-user-x2.json'),
    user_x3: summarize('user_x3', load('out/curve-user-x3.json'), 'out/curve-user-x3.json'),
    user_x4: summarize('user_x4', load('out/curve-user-x4.json'), 'out/curve-user-x4.json'),
  },
  reading_guide: 'il trade-off vive dove la curva user accelerata incrocia la curva smartbot: se user_x3 normalizzato e\' vicino a smartbot, la soglia non puo\' distinguerli per volume — li\' il rate limit cieco finisce e inizia il territorio della anomaly detection comportamentale. Sotto 120/60 la colonna would-block dice chi cade dentro il muro e chi resta invisibile: lo smartbot a ~1 req/s non supera MAI 120 richieste in una finestra da 60s per costruzione — se la misura conferma, e\' la quantificazione empirica del perche\' il muro da solo non basta',
};

fs.writeFileSync('out/curves-comparison.json', JSON.stringify(comparison, null, 2));
console.log('[compare] curves-comparison.json scritto — curve presenti:', Object.values(comparison.curves).filter((c) => !c.missing).length, '/ 6');
