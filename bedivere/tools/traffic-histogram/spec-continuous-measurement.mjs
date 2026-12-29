/**
 * spec-continuous-measurement — TASK 26 security-lane: il contratto end-user
 * della machinery continua di misura rate-limit + recommendation.
 *
 * IL CONTRATTO END-USER (frame canonico piano :321-326 — il deliverable e' la
 * MACHINERY, mai la taratura): la piattaforma misura il consumo rate-limit reale
 * in continuazione, da sola, senza che nessuno esegua nulla — e produce la
 * recommendation per l'admin: "queste soglie sono troppo lasche / troppo
 * strette, ecco l'evidenza e il suggerimento".
 *
 * L'admin e' l'utente finale: cio' che vede sono entita' nel piano dati
 * governato — la serie di misura e le recommendation — esposte via API canonica
 * entity, piu' la regola herald armata per il canale mail.
 *
 * Oracle end-user:
 *   1. SERIE VIVA: dopo traffico reale generato, le righe rate_limit_measurement
 *      appaiono da sole entro la cadenza seed (1m) + buffer — nessuno le scrive a mano.
 *   2. VERITA' DELLA MISURA: la serie vede il consumo dell'attore di misura —
 *      max_count coerente col burst sparato, snapshot canonico 500/300 corretto.
 *   3. OVER-THRESHOLD CATTURATO: l'attore che supera la soglia canonica (500)
 *      in shadow appare nell'evidenza — ref uuid nel drill-down, mai dati copiati.
 *   4. RECOMMENDATION PRODOTTA: una riga rate_limit_recommendation esiste con
 *      verdict nel vocabolario chiuso + evidence + testo italiano umano — e dopo
 *      la cattura over-threshold il verdetto diventa too_tight (stato che cambia).
 *   5. ANTI-SPAM: valutazioni ripetute a stato immutato NON duplicano la row.
 *   6. SURFACING ARMATO: la regola herald product-default per la mail esiste.
 *   7. PAGINETTA: le entita' sono esposte via API canonica entity meta.
 *
 * RED atteso pre-implementazione: le entita' non esistono, nessuna riga, nessun
 * job — la spec fallisce sul primo oracle.
 *
 * Run: bun spec-continuous-measurement.mjs — richiede bedivere-security in
 * esecuzione (dev-stack lane bedivere security) + flotta dev viva.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const GATEWAY = 'http://127.0.0.1:3001';
const SWEEP_BUFFER_SEC = 150; // cadenza 60s + dispatch latency + margine onesto
const BURST_SIZE = 555; // sopra soglia 500, dentro il margine x1.5 — borderline human-plausible per il verdetto too_tight
const OUT = 'out/spec-continuous-measurement.json';

function psql(sql) {
  const r = spawnSync('docker', ['exec', '-i', 'postgres', 'psql', '-U', 'primebrick', '-d', 'primebrick', '-qAt', '-c', sql], { encoding: 'utf8', timeout: 15000 });
  return (r.stdout ?? '').trim();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ok ${passed + failed}. ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

const evidence = { started_at: new Date().toISOString(), phases: [] };
console.log('=== spec machinery continua misura+recommendation — contratto end-user (TASK 26) ===');

// ─── preflight: la flotta deve esserci ──────────────────────────────────────
const bedivereUp = spawnSync('docker', ['ps', '--filter', 'name=bedivere-security', '--format', '{{.Names}}'], { encoding: 'utf8' }).stdout.trim();
if (!bedivereUp) {
  console.log('\nambiente assente — bedivere-security non in esecuzione: la spec non puo misurare senza il brick di lane');
  process.exit(1);
}

const { mintEphemeralAdminActor, loginActor, destroyEphemeralActor } = await import(
  new URL('../../../../primebrick-workspace/scripts/test-auth-actor.mjs', import.meta.url).href
);
const actor = await mintEphemeralAdminActor(`spec-meas-${Math.random().toString(36).slice(2, 8)}`);

try {
  const token = await loginActor({ username: actor.username, password: actor.password });
  const cookie = `access_token=${token}`;
  const uuid = psql(`SELECT uuid FROM public.user_profiles WHERE idp_username = '${actor.username}'`);
  if (!uuid) throw new Error('attore senza user_profile — mint rotto');
  const specStart = new Date().toISOString();
  console.log(`attore efimero ${actor.username} uuid ${uuid} — spec start ${specStart}`);

  // ─── fase 1: traffico reale controllato — burst macchina sopra soglia ──────
  // shadow mode: la richiesta passa sempre, il consume e' reale — l'oracolo e'
  // quello che la machinery misura, mai quello che il limiter fa (stessa config
  // e stesso bucket redis per costruzione).
  console.log(`--- fase 1: burst ${BURST_SIZE} richieste reali (sopra soglia 500, dentro margine x1.5) ---`);
  const burstStart = Date.now();
  let sent = 0, ok200 = 0;
  const CONCURRENCY = 12;
  const worker = async () => {
    while (true) {
      const i = sent++;
      if (i >= BURST_SIZE) return;
      try {
        const r = await fetch(`${GATEWAY}/svc/crm/api/v1/entities/customer/list?page_size=50&page=1`, { headers: { cookie } });
        if (r.status === 200) ok200++;
        await r.arrayBuffer().catch(() => {});
      } catch { /* la misura non dipende dal singolo fallimento di rete */ }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const burstSec = Math.round((Date.now() - burstStart) / 1000);
  console.log(`burst completato: ${ok200}/${BURST_SIZE} risposte 200 in ${burstSec}s`);
  evidence.phases.push({ phase: 'burst', sent: BURST_SIZE, ok200, seconds: burstSec });
  if (ok200 < BURST_SIZE * 0.9) {
    console.log('FAIL burst troppo degradato — la misura non sarebbe onesta, spec abortita');
    process.exit(1);
  }

  // ─── fase 2: la SERIE deve vivere da sola — polling righe measurement ──────
  console.log(`--- fase 2: attesa serie measurement + recommendation (buffer ${SWEEP_BUFFER_SEC}s + margine) ---`);
  const deadline = Date.now() + (SWEEP_BUFFER_SEC + 180) * 1000;
  let rows = 0;
  let sawOver = false;
  let recoRows = 0;
  let latestVerdict = null;
  while (Date.now() < deadline) {
    rows = Number(psql(`SELECT count(*) FROM bedivere.rate_limit_measurements WHERE sweep_at > '${specStart}' AND deleted_at IS NULL`)) || 0;
    sawOver = (Number(psql(`SELECT count(*) FROM bedivere.rate_limit_measurements WHERE sweep_at > '${specStart}' AND over_threshold_keys > 0 AND deleted_at IS NULL`)) || 0) > 0;
    recoRows = Number(psql(`SELECT count(*) FROM bedivere.rate_limit_recommendations WHERE created_at > '${specStart}' AND deleted_at IS NULL`)) || 0;
    latestVerdict = psql(`SELECT verdict FROM bedivere.rate_limit_recommendations WHERE created_at > '${specStart}' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1`);
    if (rows > 0 && sawOver && recoRows > 0 && latestVerdict === 'too_tight') break;
    await sleep(10000);
    process.stdout.write(`  ...measurement rows=${rows} over=${sawOver} reco=${recoRows} verdict=${latestVerdict || 'nessuno'}\n`);
  }

  // oracle 1 — la serie vive da sola
  check('SERIE VIVA: righe measurement appaiono da sole dopo traffico reale', rows > 0, `rows=${rows}`);

  // oracle 2 — verita' della misura
  const truthRow = psql(`SELECT json_build_object('max_count', max_count, 'active_keys', active_keys, 'canonical_points', canonical_points, 'canonical_duration_sec', canonical_duration_sec, 'over_threshold_keys', over_threshold_keys)::text FROM bedivere.rate_limit_measurements WHERE sweep_at > '${specStart}' AND deleted_at IS NULL ORDER BY sweep_at DESC LIMIT 1`);
  let truth = null;
  try { truth = JSON.parse(truthRow); } catch { /* row assente */ }
  check('VERITA: snapshot canonico 500/300 nella misura', truth?.canonical_points === 500 && truth?.canonical_duration_sec === 300, truthRow.slice(0, 120));
  check('VERITA: max_count raggiunge il burst sparato (lower bound onesta)', truth !== null && truth.max_count >= 400, `max_count=${truth?.max_count} — burst ${BURST_SIZE} in ${burstSec}s`);

  // oracle 3 — over-threshold catturato con ref uuid
  check('OVER-THRESHOLD: la misura cattura il consumo oltre soglia 500 in shadow', sawOver);
  const drillRaw = psql(`SELECT count(*) FROM bedivere.rate_limit_measurements WHERE sweep_at > '${specStart}' AND over_threshold_keys > 0 AND over_threshold_refs::text LIKE '%${uuid}%' AND deleted_at IS NULL`);
  check('OVER-THRESHOLD: drill-down porta il ref uuid attore (riferimento, mai copia dati)', (Number(drillRaw) || 0) > 0, `drill rows=${drillRaw}`);

  // oracle 4 — recommendation prodotta e verdetto maturo
  check('RECOMMENDATION: la machinery produce la row da sola', recoRows > 0, `reco rows=${recoRows}`);
  const latestReco = psql(`SELECT json_build_object('verdict', verdict, 'has_text', length(coalesce(recommendation_text,''))>40, 'has_evidence', evidence IS NOT NULL)::text FROM bedivere.rate_limit_recommendations WHERE created_at > '${specStart}' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1`);
  let reco = null;
  try { reco = JSON.parse(latestReco); } catch { /* assente */ }
  const VOCAB = ['validated', 'too_tight', 'too_loose', 'insufficient_evidence'];
  check('RECOMMENDATION: verdict nel vocabolario chiuso', reco !== null && VOCAB.includes(reco.verdict), `verdict=${reco?.verdict}`);
  check('RECOMMENDATION: evidence jsonb + testo umano italiano presenti', reco?.has_text === true && reco?.has_evidence === true);
  check('RECOMMENDATION: verdetto too_tight dopo cattura over-threshold borderline', reco?.verdict === 'too_tight', `verdict=${reco?.verdict}`);

  // oracle 5 — anti-spam: mai due rows consecutive con lo stesso verdict
  const dupeConsecutive = psql(`SELECT count(*) FROM (SELECT verdict, lag(verdict) OVER (ORDER BY created_at) prev FROM bedivere.rate_limit_recommendations WHERE created_at > '${specStart}' AND deleted_at IS NULL) t WHERE verdict IS NOT DISTINCT FROM prev`);
  check('ANTI-SPAM: mai due rows consecutive con lo stesso verdict', (Number(dupeConsecutive) || 0) === 0, `dupe-consecutive=${dupeConsecutive}`);

  // oracle 6 — surfacing armato: regola herald product-default materializzata
  const heraldRule = psql(`SELECT count(*) FROM herald.notification_rules WHERE system_key = 'herald.default.rate_limit_recommendation' AND deleted_at IS NULL`);
  check('SURFACING: regola herald rate_limit_recommendation armata (mail path)', (Number(heraldRule) || 0) > 0, `rules=${heraldRule}`);

  // oracle 7 — paginetta: le entita' esposte via API canonica entity meta.
  // La flotta dev e' una zuppa multi-lane: tre repliche bedivere (UAT pin,
  // compliance-lane, security-lane) rispondono in round-robin deterministico
  // sul gateway /svc/bedivere — misurato empiricamente: 404 200 404 404 200…
  // dove il 200 e' la replica di lane (le altre non portano questo codice).
  // Tre richieste consecutive coprono sempre la lane — mai stochastico.
  // Il direct-mesh pinning non e' percorribile per costruzione: la mesh
  // esige il proof-of-possession che solo il gateway appone (AUTH_SIGNATURE_
  // MISSING direct — la postura e' vera), quindi l'oracle misura il path
  // canonico end-user attraverso il gateway, com'e' giusto che sia.
  const metaViaGateway = async (entity) => {
    let last = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await fetch(`${GATEWAY}/svc/bedivere/api/v1/entities/${entity}/meta`, { headers: { cookie } });
      last = r.status;
      await r.arrayBuffer().catch(() => {});
      if (r.status === 200) return 200;
    }
    return last;
  };
  const metaStatus = await metaViaGateway('rate_limit_measurement');
  check('PAGINETTA: entity rate_limit_measurement esposta via API canonica (meta)', metaStatus === 200, `status=${metaStatus}`);
  const metaRecoStatus = await metaViaGateway('rate_limit_recommendation');
  check('PAGINETTA: entity rate_limit_recommendation esposta via API canonica (meta)', metaRecoStatus === 200, `status=${metaRecoStatus}`);

  evidence.finished_at = new Date().toISOString();
  evidence.result = { passed, failed };
  fs.writeFileSync(OUT, JSON.stringify(evidence, null, 2));
} finally {
  await destroyEphemeralActor(actor).catch(() => {});
}

console.log(`\n=== ${failed === 0 ? 'GREEN' : 'RED'} — ${passed} ok, ${failed} fail ===`);
if (failures.length) console.log(`fallite: ${failures.join(' | ')}`);
process.exit(failed === 0 ? 0 : 1);
