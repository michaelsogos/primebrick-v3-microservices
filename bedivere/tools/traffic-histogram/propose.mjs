/**
 * propose.mjs — TRADE-OFF ANALYZER nel frame canonico (TASK 23, sweep-fase + canonico live 2026-12-29).
 *
 * Frame canonico (piano security): la soglia e' un trade-off tra curve misurate.
 * La meccanica empirica decodificata con mech-probe (ledger piano TASK22/23):
 *
 *   - consumo esattamente 1:1 per richiesta authed;
 *   - 1 evento would-block per consume oltre soglia, nel log della replica servente;
 *   - block_sec estende la chiave a +block_sec al breach (retry_after=300 al breach);
 *   - la finestra e' FISSA per chiave: nasce al primo consume (setup incluso, mai
 *     osservato negli artifact) e il count si resetta alla scadenza — l'allineamento
 *     di fase e' una variabile aleatoria intrinseca del rate limiting fixed-window.
 *
 * Il modello e' lo SWEEP DI FASE: per ogni curva si simulano N allineamenti di
 * finestra fissa sulla timeline empirica — l'escape probability e' il dato onesto.
 *
 * IL CANONICO E' LETTO LIVE DAL DB (2026-12-29, ratifica utente 500/5): la
 * machinery continua valuta la configurazione che la flotta applica DAVVERO in
 * questo momento, mai una costante hardcoded che mente al primo flip.
 *
 * Validazione: l'esito misurato (reharvest multi-istanza) deve stare nel possibility
 * set dello sweep della config DELL'EPOCA DI MISURA. Esito impossibile = POLLUTED,
 * urlato con evidenza, mai validato contro (iter2 golden case).
 *
 * Run: bun propose.mjs [--dir out] [--out out/proposal-tradeoff.json]
 */
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const argv = process.argv.slice(2);
function argVal(name, fallback) {
  const i = argv.indexOf(`--${name}`);
  return i !== -1 ? argv[i + 1] : fallback;
}
const DIR = argVal('dir', 'out');
const OUT = argVal('out', join(DIR, 'proposal-tradeoff.json'));
const ARCHIVE_ITER2 = join(DIR === 'out' ? '.' : DIR, 'out-120x60-archive');
const PHASES = 60;

const ACTORS = [
  ['bot_sequential_reference', 'curve-bot-puro.json', 'bot-puro', 'bot puro — velocita macchina seriale'],
  ['smartbot', 'curve-smartbot.json', 'smartbot', 'smart bot — ~1 azione/sec human-mimic'],
  ['user_x1', 'curve-user-x1.json', 'user-x1', 'umano realistico x1'],
  ['user_x2', 'curve-user-x2.json', 'user-x2', 'umano accelerato x2'],
  ['user_x3', 'curve-user-x3.json', 'user-x3', 'umano accelerato x3 (oltre il fisico)'],
  ['user_x4', 'curve-user-x4.json', 'user-x4', 'umano accelerato x4 (oltre il fisico)'],
];

function failLoud(msg) {
  console.error(`[propose] RIFIUTO — ${msg}`);
  process.exit(1);
}

function psql(sql) {
  const r = spawnSync('docker', ['exec', '-i', 'postgres', 'psql', '-U', 'primebrick', '-d', 'primebrick', '-qAt', '-c', sql], { encoding: 'utf8', timeout: 15000 });
  return (r.stdout ?? '').trim();
}

function readCanonicalConfig() {
  const points = Number(psql("SELECT value FROM system.config_entries WHERE key='security_rate_limit_authed_user_points' AND deleted_at IS NULL"));
  const duration = Number(psql("SELECT value FROM system.config_entries WHERE key='security_rate_limit_authed_user_duration_sec' AND deleted_at IS NULL"));
  const enforce = psql("SELECT value FROM system.config_entries WHERE key='security_rate_limit_authed_enforce' AND deleted_at IS NULL");
  if (!Number.isFinite(points) || points <= 0 || !Number.isFinite(duration) || duration <= 0) {
    failLoud(`canonico illeggibile dal DB live (points='${points}' duration='${duration}') — la recommendation valuta la config che la flotta applica davvero: senza lettura live non esiste recommendation.`);
  }
  return { points, duration_sec: duration, enforce, source: 'live-db system.config_entries' };
}

function loadCurve(dir, file) {
  const p = join(dir, file);
  if (!fs.existsSync(p)) return null;
  try {
    const d = JSON.parse(fs.readFileSync(p, 'utf8'));
    const tl = d?.burst_report?.request_timeline;
    if (!Array.isArray(tl) || tl.length === 0) return null;
    return d;
  } catch {
    return null;
  }
}

/** Sliding-max density over an arbitrary window length — descriptive statistic. */
function slidingMaxDensity(times, windowMs) {
  let best = 0;
  let j = 0;
  for (let i = 0; i < times.length; i++) {
    while (times[i] - times[j] >= windowMs) j++;
    best = Math.max(best, i - j + 1);
  }
  return best;
}

/**
 * Fixed-window phase sweep — the correct mechanics model. For each of `phases`
 * alignments of a fixed window of `windowMs` over the empirical timeline, count
 * the maximum per-window consumption. An actor is blocked in a phase iff the max
 * count exceeds `points`. Returns escape probability and the count envelope.
 */
function sweepFixedWindows(times, windowMs, points) {
  if (!times.length) return null;
  let minMax = Infinity;
  let maxMax = 0;
  let blockedPhases = 0;
  for (let p = 0; p < PHASES; p++) {
    const phase = (p / PHASES) * windowMs;
    const counts = new Map();
    for (const t of times) {
      const w = Math.floor((t - phase) / windowMs);
      counts.set(w, (counts.get(w) ?? 0) + 1);
    }
    const mx = Math.max(...counts.values());
    minMax = Math.min(minMax, mx);
    maxMax = Math.max(maxMax, mx);
    if (mx > points) blockedPhases++;
  }
  return {
    window_ms: windowMs,
    points,
    phases: PHASES,
    blocked_phases: blockedPhases,
    escape_probability: (PHASES - blockedPhases) / PHASES,
    min_max_count: minMax,
    max_max_count: maxMax,
  };
}

/** Possibility set: what outcomes are physically possible under this config. */
function possibilitySet(sweep) {
  if (!sweep) return 'unknown';
  if (sweep.blocked_phases === 0) return 'always-free';
  if (sweep.blocked_phases === sweep.phases) return 'always-blocked';
  return 'phase-dependent';
}

function measuredOutcome(wb) {
  return wb ? 'blocked' : 'free';
}

function validateActor(sweep, measured) {
  const set = possibilitySet(sweep);
  if (set === 'always-free') {
    return measured === 'free'
      ? { consistent: true, predicted_outcome: 'free', possibility_set: set }
      : { consistent: false, predicted_outcome: 'free', possibility_set: set, pollution: 'measured-blocked-impossible-under-config' };
  }
  if (set === 'always-blocked') {
    return measured === 'blocked'
      ? { consistent: true, predicted_outcome: 'blocked', possibility_set: set }
      : { consistent: false, predicted_outcome: 'blocked', possibility_set: set, pollution: 'measured-free-impossible-under-config' };
  }
  // phase-dependent: entrambi gli esiti legittimi — mai falsa precisione
  return { consistent: true, predicted_outcome: 'phase-dependent', possibility_set: set, borderline_declared: true };
}

function timesOf(curve) {
  return curve.burst_report.request_timeline.map((e) => e[0]).sort((a, b) => a - b);
}

// ─── carica famiglia iter3 — MAI recommendation monca ────────────────────────
const iter3 = {};
const missing = [];
for (const [key, file] of ACTORS) {
  const d = loadCurve(DIR, file);
  if (!d) missing.push(`${key} (${file})`);
  else iter3[key] = d;
}
if (missing.length) failLoud(`famiglia curve incompleta in ${DIR} — manca la curva: ${missing.join(', ')}. Una recommendation da mezza famiglia e' peggio di nessuna.`);

const reharvestPath = join(DIR, 'reharvest-multi-instance.json');
if (!fs.existsSync(reharvestPath)) failLoud(`verita' misurata assente: ${reharvestPath} — la validazione contro il reale e' obbligatoria, mai auto-dichiararsi giusti.`);
const truth = JSON.parse(fs.readFileSync(reharvestPath, 'utf8'));

// ─── canonico LIVE — la machinery continua valuta cio' che la flotta applica ──
const canonical = readCanonicalConfig();
const canonicalWindowMs = canonical.duration_sec * 1000;

// ─── density analysis descrittiva + sweep al canonico ────────────────────────
const density_analysis = {};
const sweepsCanonical = {};
for (const [key, , , label] of ACTORS) {
  const times = timesOf(iter3[key]);
  const span = times[times.length - 1] - times[0];
  density_analysis[key] = {
    total_requests: iter3[key].burst_report.requests_sent,
    span_sec: Math.round(span / 1000),
    max_density_per_60s: slidingMaxDensity(times, 60000),
    max_density_per_300s: slidingMaxDensity(times, 300000),
    label,
  };
  sweepsCanonical[key] = sweepFixedWindows(times, canonicalWindowMs, canonical.points);
}

// ─── validazione iter3 contro la verita' misurata sotto la config DELL'EPOCA (300/300) ─
const validation3 = {};
for (const [key, , slug] of ACTORS) {
  const times = timesOf(iter3[key]);
  const sweepEra = sweepFixedWindows(times, 300000, 300);
  const wb = truth['iter3-300x300']?.[slug]?.would_block ?? null;
  const measured = measuredOutcome(wb);
  validation3[key] = {
    measured_outcome: measured,
    measured_detail: wb,
    sweep: sweepEra,
    ...validateActor(sweepEra, measured),
  };
}

// ─── analisi iter2 (archivio 120/60) + pollution detection ───────────────────
const validation2 = {};
const pollution2 = [];
let iter2ActorsPresent = 0;
for (const [key, file, slug] of ACTORS) {
  const d = loadCurve(ARCHIVE_ITER2, file);
  if (!d) continue;
  iter2ActorsPresent++;
  const times = timesOf(d);
  const sweep = sweepFixedWindows(times, 60000, 120);
  const wb = truth['iter2-120x60']?.[slug]?.would_block ?? null;
  const measured = measuredOutcome(wb);
  const v = { measured_outcome: measured, measured_detail: wb, sweep, ...validateActor(sweep, measured) };
  validation2[key] = v;
  if (!v.consistent) pollution2.push({ actor: key, ...v });
}

// ─── sensitivity sweep per candidati — la paginetta del trade-off ────────────
const CANDIDATES = [200, 300, 400, 500, 600];
if (!CANDIDATES.includes(canonical.points)) CANDIDATES.push(canonical.points);
CANDIDATES.sort((a, b) => a - b);
const sensitivity = {};
for (const [key, , , label] of ACTORS) {
  const times = timesOf(iter3[key]);
  sensitivity[key] = { label, per_candidate: {} };
  for (const pts of CANDIDATES) {
    const s = sweepFixedWindows(times, canonicalWindowMs, pts);
    sensitivity[key].per_candidate[`${pts}/${canonical.duration_sec}`] = {
      escape_probability: s.escape_probability,
      blocked_phases: `${s.blocked_phases}/${s.phases}`,
      min_max_count: s.min_max_count,
      max_max_count: s.max_max_count,
    };
  }
}

// ─── banda di separazione al canonico ────────────────────────────────────────
const x1 = sweepsCanonical.user_x1;
const x2 = sweepsCanonical.user_x2;
const x3 = sweepsCanonical.user_x3;
const x4 = sweepsCanonical.user_x4;
const bot = sweepsCanonical.bot_sequential_reference;
const smart = sweepsCanonical.smartbot;
const separation_band = {
  realistic_human_x1_escape: x1.escape_probability,
  accelerated_x2_escape: x2.escape_probability,
  accelerated_x3_escape: x3.escape_probability,
  bot_escape: bot.escape_probability,
  smartbot_escape: smart.escape_probability,
  lower_bound: density_analysis.user_x3.max_density_per_300s,
  upper_bound: density_analysis.bot_sequential_reference.max_density_per_300s,
  width: density_analysis.bot_sequential_reference.max_density_per_300s - density_analysis.user_x3.max_density_per_300s,
  reading: 'escape probability per curva al canonico live — la fase fixed-window e\' aleatoria: la banda si legge in probabilita\', mai in verdetti binari',
};

// ─── verdetto sul canonico live ──────────────────────────────────────────────
const pct = (v) => `${Math.round(v * 100)}%`;
const frictionX2 = Math.round((1 - x2.escape_probability) * 100);
const frictionX3 = Math.round((1 - x3.escape_probability) * 100);
const frictionX4 = Math.round((1 - x4.escape_probability) * 100);
const touchesRealistic = x1.escape_probability < 1;
const botSurvives = bot.escape_probability > 0;
const verdictToken = touchesRealistic || botSurvives ? 'MESSA IN DISCUSSIONE' : 'VALIDATO';

const candidatoLabel = `${canonical.points} richieste / ${canonical.duration_sec} secondi`;
const candKey = (pts) => `${pts}/${canonical.duration_sec}`;
const sensRows = CANDIDATES.map((pts) => {
  const row = (k) => pct(sensitivity[k].per_candidate[candKey(pts)].escape_probability);
  return `${pts}: x1 ${row('user_x1')}, x2 ${row('user_x2')}, x3 ${row('user_x3')}, x4 ${row('user_x4')}, smartbot ${row('smartbot')}, bot ${row('bot_sequential_reference')}`;
}).join(' | ');

const frictionParts = [];
if (frictionX2 > 0) frictionParts.push(`x2 bloccato nel ${frictionX2}% delle fasi`);
if (frictionX3 > 0) frictionParts.push(`x3 bloccato nel ${frictionX3}% delle fasi`);
if (frictionX4 > 0) frictionParts.push(`x4 bloccato nel ${frictionX4}% delle fasi`);

const verdictText = [
  `VERDETTO sul canonico ${candidatoLabel} (shadow enforce=${canonical.enforce}): ${verdictToken}.`,
  `L'umano realistico x1 (${density_analysis.user_x1.total_requests} richieste in ${density_analysis.user_x1.span_sec}s, densita' max ${density_analysis.user_x1.max_density_per_300s}/300s) sfugge al blocco nel ${pct(x1.escape_probability)} degli allineamenti di finestra.`,
  `Il bot puro (${density_analysis.bot_sequential_reference.total_requests} richieste) sfugge nel ${pct(bot.escape_probability)} — la separazione fisica ${bot.escape_probability === 0 ? 'e\' confermata: il muro di volume ammazza la velocita\' macchina' : 'NON regge: il bot sopravvive, la soglia e\' troppo lasca'}.`,
  frictionParts.length
    ? `Attrito dichiarato sulle curve accelerate: ${frictionParts.join(', ')} — la lotteria di fase fixed-window e' meccanica reale: la stessa curva sfugge o viene bloccata a seconda di dove cade il confine di finestra, non del comportamento.`
    : `Nessun attrito sulle curve realistico/accelerate x1-x2: passano in tutti gli allineamenti.`,
  frictionX3 > 0
    ? `Nota di frame: il canonico recita "ammazza il 10x, non sfiora il 3x" — a ${candidatoLabel} il 3x viene sfiorato nel ${frictionX3}% delle fasi; la fascia che lo rispetta integralmente sta sopra questa soglia.`
    : `Il vincolo di frame "non sfiora il 3x" e' rispettato integralmente.`,
  `Lo smart bot a ritmo umano sfugge nel ${pct(smart.escape_probability)}: in quella banda il muro di volume e' cieco per costruzione — serve la detection comportamentale, mai una soglia piu' stretta.`,
  `Tabella candidati (escape probability, finestra ${canonical.duration_sec}s): ${sensRows}.`,
  pollution2.length ? `ATTENZIONE: la misura iter2 (120/60) e' polluted — esiti fisicamente impossibili sotto la config dichiarata per ${pollution2.map((p) => p.actor).join(', ')} — la flotta mista dell'era rende quella tabella invalida come truth.` : '',
].filter(Boolean).join(' ');

// ─── artifact ────────────────────────────────────────────────────────────────
const artifact = {
  generated_at: new Date().toISOString(),
  model: 'fixed-window phase-sweep (60 fasi) — meccanica empirica mech-probe 2026-12-28: consumo 1:1, finestra fissa per chiave dal primo consume, block_sec estende al breach, fase aleatoria intrinseca',
  canonical,
  density_analysis,
  separation_band,
  sweep_analysis_canonical: Object.fromEntries(ACTORS.map(([k]) => [k, sweepsCanonical[k]])),
  validation: {
    iter3_300x300: {
      per_actor: validation3,
      consistent: Object.values(validation3).every((v) => v.consistent),
      reading: 'validazione contro la config DELL EPOCA di misura (300/300) — esito misurato dentro il possibility set dello sweep — phase-dependent dichiara entrambi legittimi',
    },
    iter2_120x60: {
      per_actor: validation2,
      actors_present: iter2ActorsPresent,
      polluted: pollution2.length > 0,
      pollution_detail: pollution2,
      reading: pollution2.length
        ? 'POLLUTED: esiti impossibili sotto config corretta — la misura iter2 non puo\' validare alcun modello (flotta mista era)'
        : 'esiti iter2 consistenti col modello',
    },
  },
  sensitivity_candidates_window_sec: canonical.duration_sec,
  sensitivity_candidates_300s_window: sensitivity,
  verdict_on_canonical: {
    candidate: `${candidatoLabel}, shadow enforce=${canonical.enforce}`,
    verdict: verdictToken,
    friction_declared: { x2_blocked_pct: frictionX2, x3_blocked_pct: frictionX3, x4_blocked_pct: frictionX4 },
    recommendation_text_it: verdictText,
  },
  declared_approximations: [
    'consumo 1:1 per richiesta authed — non piu\' approssimazione ma fatto empirico mech-probe (count redis == richieste, entrambe le repliche)',
    'la fase della finestra reale di ogni corsa e\' incognita (chiave creata al primo consume del setup, mai osservato negli artifact): lo sweep copre tutti gli allineamenti invece di indovinarne uno',
    'setup-consumption pre-burst non misurato: le timeline partono dal burst — il count reale in prima finestra puo\' includere richieste di setup, lo sweep su burst-only e\' conservativo verso free',
    'residuo bot iter3: primo evento a 531 richieste burst invece di ~301 — coerente con reset di finestra mid-burst + after_requests che conta la timeline burst mai il count di finestra; retry_after 250<300 non spiegato pulitamente, dichiarato',
    'residuo smartbot iter2: blocked misurato con max teorico 57<120 — impossibile sotto config corretta, attribuito alla flotta mista compliance-stantia dell era, non verificabile retroattivamente, dichiarato',
    'le curve sono sessioni sintetiche compresse in ~4 minuti — il lavoro reale si distribuisce nel tempo, l attrito reale atteso e\' inferiore al misurato',
  ],
};

fs.mkdirSync(dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(artifact, null, 2));
console.log(`[propose] artifact: ${OUT}`);
console.log(`[propose] canonico live: ${candidatoLabel} enforce=${canonical.enforce}`);
console.log(`[propose] iter3 consistente: ${artifact.validation.iter3_300x300.consistent} — iter2 polluted: ${artifact.validation.iter2_120x60.polluted}`);
console.log(`[propose] verdetto: ${artifact.verdict_on_canonical.verdict}`);
