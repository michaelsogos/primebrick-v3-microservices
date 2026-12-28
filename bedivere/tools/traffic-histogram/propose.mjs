/**
 * propose.mjs — genera la proposta di calibrazione soglie da un artifact di misura.
 *
 * Dottrina (arch-security-detection :1364): le soglie provisional sono "da
 * calibrazione shadow, numeri mai ratificati" — questo generatore produce la
 * proposta DERIVATA dalla misura, con formula dichiarata e denominator completo.
 * La ratifica resta dell'utente: l'output si marca provisional-pending-ratification.
 *
 * Run: bun propose.mjs --in out/artifact-calibration.json --out out/proposal-calibration.json
 */
import fs from 'node:fs';
import { dirname } from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, a) => { if (v.startsWith("--")) acc.push([v.slice(2), a[i + 1]]); return acc; }, []));
const IN = args.in ?? 'out/artifact-calibration.json';
const OUT = args.out ?? 'out/proposal-calibration.json';

const ENFORCEMENT_WINDOW_SEC = 300; // config provisional :1364 — authed user N/300sec
const HEADROOM_FACTOR = 3;

const art = JSON.parse(fs.readFileSync(IN, 'utf8'));
const events = art.totals?.consumption_events_observed ?? 0;
const duration = art.duration_sec ?? 0;
const requests = art.burst_report?.responses_observed ?? 0;
const rt = art.burst_report?.round_trip_ms ?? {};

if (!events || !duration) {
  console.error('[propose] misura vacua — eventi o durata zero, nessuna proposta onesta possibile');
  process.exit(1);
}

// Derivazione dichiarata: il consumo per-richiesta e' 1:1 verificato contro le
// risposte osservate (ratio nel report — se diverge, la proposta e' falsa e va
// investigata, mai nascosta). Il totale misurato scala linearmente alla finestra
// enforcement; headroom x3 copre: hardware/latenze produzione piu' veloci della
// fabric dev virtiofs, tab multipli sovrapposti dello stesso utente, mix di rotte
// oltre la list misurata — budget di CLASSE, non di rotta.
const scaledToWindow = events * (ENFORCEMENT_WINDOW_SEC / duration);
const proposed = Math.ceil((scaledToWindow * HEADROOM_FACTOR) / 100) * 100;
const consumptionRatio = requests ? events / requests : null;

const proposal = {
  generated_at: new Date().toISOString(),
  ratification_status: 'provisional-pending-ratification',
  source_artifact: IN,
  thresholds: {
    authed: {
      user: {
        limit: proposed,
        window_sec: ENFORCEMENT_WINDOW_SEC,
        block_sec: 300, // invariato dal provisional — la calibrazione misura il budget, la durata blocco e' policy separata
      },
    },
  },
  not_measured_this_round: 'internal/webhook/auth-public — classi non guidate in questa misura; i numeri provisional correnti restano non ratificati per esse',
  derivation_formula: `soglia = ceil( eventi_osservati(${events}) x (300s / durata_misura(${duration}s)) x headroom(${HEADROOM_FACTOR}) / 100 ) x 100 = ${proposed}`,
  measured_facts: {
    consumption_events: events,
    duration_sec: duration,
    responses_observed: requests,
    consumption_per_request_ratio: consumptionRatio === null ? 'n/a' : Number(consumptionRatio.toFixed(3)),
    round_trip_ms: rt,
    shape: art.burst_report?.shape ?? 'ignota',
    interpretation: consumptionRatio !== null && consumptionRatio > 0.9 && consumptionRatio <= 1
      ? 'consumo 1:1 con le richieste — la scala lineare e' + "'" + ' onesta'
      : 'RATIO ANOMALO — il consumo non segue 1:1 le richieste: investigare prima di ratificare',
  },
  headroom_rationale: 'x3 — hardware/latenza produzione piu\' veloci della fabric dev virtiofs; tab multipli sovrapposti stesso utente; mix rotte oltre la list misurata (budget di classe, non di rotta). Fattore dichiarato, la ratifica puo\' stringerlo o allargarlo con cognizione',
  denominator: {
    perimeter_covered: art.denominator?.perimeter_covered ?? 'n/a',
    perimeter_not_covered: `${art.denominator?.perimeter_not_covered ?? 'n/a'}; classi internal/webhook non misurate in questa corsa`,
    duration_observed_sec: duration,
    traffic_type: art.denominator?.traffic_type ?? 'n/a',
    stack: art.denominator?.stack ?? 'n/a',
  },
};

fs.mkdirSync(dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(proposal, null, 2));
console.log(`[propose] soglia authed.user proposta: ${proposed}/${ENFORCEMENT_WINDOW_SEC}s — da ${events} eventi in ${duration}s, ratio consumo/richieste ${consumptionRatio?.toFixed(2)}`);
