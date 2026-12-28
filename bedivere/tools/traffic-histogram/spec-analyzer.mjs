/**
 * spec-analyzer.mjs — TASK 23 spec end-user del trade-off analyzer (v2 sweep-fase).
 *
 * END-USER SEMANTICS: l'utente legge la recommendation dell'analyzer — la
 * "paginetta" del frame canonico. La spec verifica cio' che l'utente riceve
 * SECONDO LA MECCANICA EMPIRICA DECODIFICATA (mech-probe 2026-12-28):
 *
 *   - il modello corretto e' fixed-window phase-sweep, mai densita' sliding:
 *     la fase della finestra e' aleatoria per costruzione (chiave nata al primo
 *     consume del setup, mai osservata) — l'escape probability e' l'onesta',
 *     il verdetto binario di densita' era falsa precisione;
 *   - la validazione e' consistency nel possibility set + POLLUTION DETECTION:
 *     un esito misurato impossibile sotto la config corretta prova la misura
 *     invalida (iter2 golden case) — la machinery che non distingue evidenza
 *     avvelenata e' peggio di nessuna machinery.
 *
 * NON-VACUITY: W6 prova il rifiuto di input tronco.
 *
 * Run: bun spec-analyzer.mjs
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; failures.push(name); console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

console.log('[spec-analyzer] run analyzer sulle evidenze reali...');
const run = spawnSync('bun', ['propose.mjs'], { encoding: 'utf8', timeout: 60000 });
if (run.status !== 0) {
  console.log(`[spec-analyzer] analyzer exit ${run.status}: ${(run.stderr ?? run.stdout ?? '').slice(0, 400)}`);
  console.log('RED — analyzer non eseguibile');
  process.exit(1);
}
const art = JSON.parse(fs.readFileSync('out/proposal-tradeoff.json', 'utf8'));

// W1 — sweep analysis per tutti e 6 gli attori da timeline reali + separazione fisica
{
  const s = art.sweep_analysis_canonical ?? {};
  const actors = ['bot_sequential_reference', 'smartbot', 'user_x1', 'user_x2', 'user_x3', 'user_x4'];
  const missing = actors.filter((a) => typeof s[a]?.escape_probability !== 'number' || s[a]?.phases !== 60);
  check('W1a sweep analysis: tutti e 6 gli attori con escape_probability da sweep 60 fasi su timeline reale', missing.length === 0, `mancano: ${missing}`);
  const botBlocked = s.bot_sequential_reference?.blocked_phases === 60;
  const x1Free = s.user_x1?.blocked_phases === 0;
  check('W1b separazione fisica al canonico live: bot bloccato in TUTTE le fasi, umano realistico x1 in NESSUNA', botBlocked && x1Free,
    `bot blocked_phases=${s.bot_sequential_reference?.blocked_phases} x1 blocked_phases=${s.user_x1?.blocked_phases}`);
}

// W2 — sensitivity table: candidati multipli, escape monotona non-decrescente al crescere dei punti
{
  const sens = art.sensitivity_candidates_300s_window ?? {};
  const actors = ['user_x1', 'user_x2', 'user_x3', 'user_x4', 'smartbot', 'bot_sequential_reference'];
  const candidates = ['200/300', '300/300', '400/300', '500/300', '600/300'];
  const missingSens = actors.filter((a) => candidates.some((c) => typeof sens[a]?.per_candidate?.[c]?.escape_probability !== 'number'));
  check('W2a sensitivity table: 6 attori x 5 candidati con escape probability', missingSens.length === 0, `mancano: ${missingSens}`);
  const violations = [];
  for (const a of actors) {
    const row = candidates.map((c) => sens[a]?.per_candidate?.[c]?.escape_probability ?? 0);
    for (let i = 1; i < row.length; i++) if (row[i] < row[i - 1]) violations.push(`${a}@${candidates[i]}`);
  }
  check('W2b escape monotona non-decrescente al crescere della soglia per ogni curva', violations.length === 0, `violazioni: ${violations}`);
}

// W3 — validazione iter3: ogni esito misurato DENTRO il possibility set; x2 phase-dependent dichiarato
{
  const v = art.validation?.iter3_300x300?.per_actor ?? {};
  const actors = Object.keys(v);
  const inconsistent = actors.filter((a) => v[a].consistent !== true);
  check('W3a iter3: ogni attore validato consistent — esito misurato dentro il possibility set dello sweep',
    actors.length === 6 && inconsistent.length === 0, `inconsistent: ${inconsistent}`);
  check('W3b iter3: possibility set corretti — x1/smartbot always-free, x3/x4/bot always-blocked',
    v.user_x1?.possibility_set === 'always-free' && v.smartbot?.possibility_set === 'always-free'
    && v.user_x3?.possibility_set === 'always-blocked' && v.user_x4?.possibility_set === 'always-blocked'
    && v.bot_sequential_reference?.possibility_set === 'always-blocked',
    `x1=${v.user_x1?.possibility_set} smart=${v.smartbot?.possibility_set} x3=${v.user_x3?.possibility_set} x4=${v.user_x4?.possibility_set} bot=${v.bot_sequential_reference?.possibility_set}`);
  check('W3c iter3: x2 phase-dependent con borderline dichiarato — mai falsa precisione sul caso di fase',
    v.user_x2?.possibility_set === 'phase-dependent' && v.user_x2?.borderline_declared === true && v.user_x2?.measured_outcome === 'free',
    `x2 set=${v.user_x2?.possibility_set} borderline=${v.user_x2?.borderline_declared} measured=${v.user_x2?.measured_outcome}`);
}

// W4 — iter2 POLLUTION DETECTION: esiti impossibili sotto config corretta urlati, mai validati come truth
{
  const i2 = art.validation?.iter2_120x60 ?? {};
  const polluted = i2.polluted === true;
  const detail = i2.pollution_detail ?? [];
  const actors = detail.map((p) => p.actor);
  check('W4a iter2: pollution flag attivo — la misura era e' + ' invalida e la machinery lo urla', polluted, `polluted=${i2.polluted}`);
  check('W4b iter2: il dettaglio copre i casi impossibili x1 e smartbot (max teorico sotto soglia, blocked misurato)',
    actors.includes('user_x1') && actors.includes('smartbot'), `dettaglio: ${actors}`);
  check('W4c iter2: mai validazione su truth avvelenata — nessun attore polluted marcato consistent',
    detail.every((p) => p.consistent === false), detail.filter((p) => p.consistent !== false).map((p) => p.actor).join(','));
}

// W5 — verdetto canonico leggibile: italiano, evidenza numerica, verdetto esplicito
{
  const t = art.verdict_on_canonical?.recommendation_text_it ?? '';
  check('W5a recommendation italiana presente e sostanziosa (>300 char)', t.length > 300, `len=${t.length}`);
  check('W5b la recommendation cita evidenza numerica e la lotteria di fase', /\d+/.test(t) && /fase|allineament/i.test(t) && /%/.test(t), t.slice(0, 120));
  const canonPts = String(art.canonical?.points ?? '');
  check('W5c verdetto esplicito sul canonico LIVE (points dal DB via artifact) con valutazione', canonPts.length > 0 && t.includes(canonPts) && /validat|discussione|lasch|strett|conferm/i.test(t), `canonPts=${canonPts} — ` + t.slice(0, 100));
  check('W5d il verdetto dichiara la pollution iter2 quando presente', /pollut|invalid|avvelenat/i.test(t), t.slice(-160));
}

// W6 — NON-VACUITY: input tronco -> rifiuto urlato
{
  fs.mkdirSync('out/__vacuity', { recursive: true });
  for (const f of fs.readdirSync('out')) {
    if (f.startsWith('curve-') && f.endsWith('.json') && !f.includes('bot-puro')) fs.copyFileSync(`out/${f}`, `out/__vacuity/${f}`);
  }
  fs.copyFileSync('out/reharvest-multi-instance.json', 'out/__vacuity/reharvest-multi-instance.json');
  const vr = spawnSync('bun', ['propose.mjs', '--dir', 'out/__vacuity', '--out', 'out/__vacuity/proposal.json'], { encoding: 'utf8', timeout: 60000 });
  check('W6 input tronco: analyzer esce non-zero con errore urlato — mai recommendation da mezza famiglia',
    vr.status !== 0 && /bot/i.test((vr.stderr ?? '') + (vr.stdout ?? '')),
    `exit=${vr.status} out=${((vr.stderr ?? '') + (vr.stdout ?? '')).slice(0, 120)}`);
  fs.rmSync('out/__vacuity', { recursive: true, force: true });
}

// W7 — approssimazioni dichiarate: fase incognita, setup non misurato, finestra fissa, residuo bot
{
  const ap = (art.declared_approximations ?? []).join(' ');
  check('W7 approssimazioni dichiarate: sweep-fase + setup non misurato + fixed-window + residuo bot',
    /fase/i.test(ap) && /setup/i.test(ap) && /finestra|window|fixed/i.test(ap) && /bot/i.test(ap), ap.slice(0, 150));
}

console.log(`\n[spec-analyzer] ${pass} pass, ${fail} fail`);
if (failures.length) console.log('FAILURES:', failures.join(' | '));
process.exit(fail ? 1 : 0);
