/**
 * SPEC — slice 5 full-scale: la calibrazione H3 vera (security-lane, 2026-12-28).
 *
 * End-user truths encoded — fonte: arch-security-detection plan :1106 H3
 * (useBulkActions.svelte.ts:107-132 — loop paginato SEQUENZIALE await-per-pagina
 * a velocita' macchina, 100-200 richieste per enumerazione bulk):
 *
 *  C1 FORMA H3 VERITIERA: la misura usa il loop sequenziale (concurrency 1,
 *     await-per-request), mai ondate parallele — la forma dichiarata nel
 *     denominator e' quella del browser reale.
 *  C2 SCALA FINESTRA ENFORCEMENT: la misura copre almeno 240 secondi — la
 *     scala della finestra enforcement (300s, config provisional :1364) —
 *     mai uno spottazzo da 25s spacciato per calibrazione.
 *  C3 CONSUMO REALE OSSERVATO: istogramma authed con eventi > 0 su piu'
 *     bucket temporali — la misura fotografa traffico, non silenzio.
 *  C4 PROPOSTA NUMERICA DERIVATA: esiste l'artifact proposta con soglie
 *     per-classe numeriche, formula di derivazione dichiarata, denominator
 *     completo, marcatura provisional-pending-ratification — mai numeri
 *     inventati scollegati dalla misura.
 *  C5 ATTORE PULITO: l'ephemeral actor e' distrutto — zero residui.
 *
 * Run: bun spec-calibration.mjs  (host; flotta dev viva, gateway :3001)
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

let pass = 0, fail = 0;
async function check(name, fn) {
  try { await fn(); pass++; console.log(`PASS ${name}`); }
  catch (e) { fail++; console.log(`FAIL ${name} — ${String(e.message ?? e).slice(0, 280)}`); }
}

const ART = 'out/artifact-calibration.json';
const PROP = 'out/proposal-calibration.json';

console.log('--- esecuzione misura full-scale (forma h3, ~4.5 minuti) ---');
let harnessError = null;
try {
  execFileSync('bun', ['harness.mjs', '--mode', 'authed', '--shape', 'h3', '--duration-sec', '270', '--out', ART], {
    encoding: 'utf8', timeout: 330000, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env },
  });
} catch (e) { harnessError = String(e.message ?? e).slice(0, 200); }

await check('C0-harness-runs', async () => {
  assert.ok(!harnessError, `fallito: ${harnessError}`);
});

const art = JSON.parse(fs.readFileSync(ART, 'utf8'));

await check('C1-h3-shape-truthful', async () => {
  assert.ok((art.denominator?.traffic_type ?? '').includes('h3'), `il denominator deve dichiarare forma h3: ${art.denominator?.traffic_type}`);
  assert.equal(art.burst_report?.shape, 'h3-sequential-loop', `shape registrata: ${art.burst_report?.shape}`);
  assert.equal(art.burst_report?.concurrency, 1, `la forma H3 e' sequenziale per costruzione — concurrency: ${art.burst_report?.concurrency}`);
});

await check('C2-enforcement-window-scale', async () => {
  assert.ok((art.duration_sec ?? 0) >= 240, `la misura deve coprire scala enforcement: ${art.duration_sec}s`);
});

await check('C3-real-consumption-observed', async () => {
  const buckets = art.histograms?.authed?.buckets ?? [];
  const totalEvents = buckets.reduce((s, b) => s + (b.count ?? 0), 0);
  assert.ok(totalEvents > 0, 'istogramma authed vacuo — la misura non fotografa traffico');
  const responses200 = art.burst_report?.status_counts?.['200'] ?? 0;
  assert.ok(responses200 > 100, `il loop deve completare centinaia di pagine a velocita' macchina: 200=${responses200}`);
});

console.log('--- generazione proposta dalla misura ---');
try {
  execFileSync('bun', ['propose.mjs', '--in', ART, '--out', PROP], { encoding: 'utf8', timeout: 30000 });
} catch { /* assente/rotto — C4 fallira' onesto */ }

await check('C4-derived-numeric-proposal', async () => {
  assert.ok(fs.existsSync(PROP), 'artifact proposta assente — propose.mjs non implementato');
  const p = JSON.parse(fs.readFileSync(PROP, 'utf8'));
  assert.ok(p.thresholds?.authed?.user?.limit > 0, 'soglia authed user numerica assente');
  assert.ok(p.derivation_formula, 'formula di derivazione dichiarata assente');
  assert.equal(p.ratification_status, 'provisional-pending-ratification', `status: ${p.ratification_status}`);
  assert.ok(p.denominator?.perimeter_covered && p.denominator?.duration_observed_sec > 0, 'denominator incompleto');
});

await check('C5-actor-cleanup', async () => {
  assert.equal(art.cleanup?.actor_destroyed, true, `cleanup: ${JSON.stringify(art.cleanup)}`);
});

console.log(`\n${fail === 0 ? 'SPEC GREEN' : 'SPEC RED'} (${pass} pass, ${fail} fail)`);
process.exit(fail === 0 ? 0 : 1);
