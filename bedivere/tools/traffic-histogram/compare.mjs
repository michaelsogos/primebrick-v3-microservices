/**
 * compare.mjs — aggrega le curve della famiglia in un comparison artifact unico.
 *
 * Frame canonico (security-rate-limit-baseline-thresholds.md): la soglia e' un
 * trade-off tra curve. Questo aggregatore e' la materia prima del trade-off
 * analyzer — normalizza ogni corsa alla finestra enforcement 300s con scala
 * lineare dichiarata e affianca le curve: bot puro (riferimento misurato e
 * preservato), smartbot, user X1..X4. NON decide nulla: produce evidenza.
 *
 * Run: bun compare.mjs
 */
import fs from 'node:fs';

const ENFORCEMENT_WINDOW_SEC = 300;

function load(path) {
  try { return JSON.parse(fs.readFileSync(path, 'utf8')); } catch { return null; }
}

function summarize(key, art) {
  if (!art) return { key, missing: true };
  const duration = art.duration_sec ?? 0;
  const events = art.totals?.consumption_events_observed ?? 0;
  const requests = art.burst_report?.responses_observed ?? 0;
  return {
    key,
    shape: art.burst_report?.shape ?? 'ignota',
    duration_sec: duration,
    requests_observed: requests,
    consumption_events: events,
    normalized_per_300s_window: duration > 0 ? Math.round(events * (ENFORCEMENT_WINDOW_SEC / duration)) : null,
    multiplier_x: art.burst_report?.scenario?.multiplier_x ?? null,
    actions_by_kind: art.burst_report?.actions_by_kind ?? null,
    round_trip_ms: art.burst_report?.round_trip_ms ?? null,
    source: key === 'bot_sequential_reference' ? 'out/artifact-calibration.json' : `out/curve-${key.replace('user_', 'user-')}.json`,
  };
}

const comparison = {
  generated_at: new Date().toISOString(),
  frame: 'trade-off curve family — frame canonico security-rate-limit-baseline-thresholds.md: la soglia blocca il 10x bot, mai tocca il 3x utente; questa evidenza e\' la materia prima, la decisione e\' dell\'utente',
  enforcement_window_normalization: `ogni curva e' normalizzata alla finestra enforcement ${ENFORCEMENT_WINDOW_SEC}s con scala lineare: eventi x (${ENFORCEMENT_WINDOW_SEC}/durata_corsa) — onesta perche' il consumo e' uniforme nel tempo dentro ogni shape`,
  curves: {
    bot_sequential_reference: summarize('bot_sequential_reference', load('out/artifact-calibration.json')),
    smartbot: summarize('smartbot', load('out/curve-smartbot.json')),
    user_x1: summarize('user_x1', load('out/curve-user-x1.json')),
    user_x2: summarize('user_x2', load('out/curve-user-x2.json')),
    user_x3: summarize('user_x3', load('out/curve-user-x3.json')),
    user_x4: summarize('user_x4', load('out/curve-user-x4.json')),
  },
  reading_guide: 'il trade-off vive dove la curva user accelerata incrocia la curva smartbot: se user_x3 normalizzato e\' vicino a smartbot, la soglia non puo\' distinguerli per volume — li\' il rate limit cieco finisce e inizia il territorio della anomaly detection comportamentale',
};

fs.writeFileSync('out/curves-comparison.json', JSON.stringify(comparison, null, 2));
console.log('[compare] curves-comparison.json scritto — curve presenti:', Object.values(comparison.curves).filter((c) => !c.missing).length, '/ 6');
