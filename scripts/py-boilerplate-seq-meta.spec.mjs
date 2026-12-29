// py-boilerplate-seq-meta.spec.mjs — W-SEQDER.1: la meta servita emette il fatto sequence.
//
// Contratto end-user: il brick author dichiara una colonna sequence-bound e la
// catena INTERA funziona come il reference TypeScript promette —
//   1. GET /api/v1/entities/test_item/meta serve la colonna con format:"sequence",
//      system_generated:true e seq:{uuid deterministico, name "<table>.<field>"}
//      (entity-meta.ts:841-868 — il FE sa renderizzare il campo: disabilitato,
//      ghost preview, mai input libero);
//   2. la create che omette il campo riceve il numero governato allocato nella
//      transazione di scrittura (runtime W-SEQNOW.1, gia' misurato in isolamento —
//      qui si misura la catena servita INTERA);
//   3. un letterale raw nel campo viene rifiutato typed — il wire contract del
//      reference: mai stringa libera, solo direttiva risolta in transazione;
//   4. l'update che omette il campo non rialloca mai — il valore persistito resta.
//
// Misura contro lo stack dev reale attraverso l'edge lancelot — il cammino del
// consumatore vero (il FE), mai meccanismi interni. Autenticazione: attore e2e
// effimero mintato con la macchina sanctioned fe-v3 + login reale (pattern
// provato di py-boilerplate-mirror.spec.mjs). Uso: node scripts/py-boilerplate-seq-meta.spec.mjs

import { spawnSync } from 'node:child_process';
import assert from 'node:assert';
import { readFileSync, readdirSync, unlinkSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const BRICK = join(HERE, '..', 'py-boilerplate');
const CTR = 'boilerplate-py';
const JAR = `seqmeta-cookies-${process.pid}.txt`;
const WORKER_IDX = 78;
const FE_DIR = process.env.FE_V3_DIR ?? 'D:/git/primebrick/primebrick-fe-v3';

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log(`  ok ${passed + failed}. ${name}`); }
  catch (e) { failed++; console.log(`  FAIL — ${name}: ${e.message}`); }
}
function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 60000, ...opts });
  return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, stdout: r.stdout || '' };
}
function psql(sql) {
  // il container dev si chiama "postgres" nella flotta corrente — e il fallimento
  // DEVE essere rumoroso: uno stdout vuoto per container assente e' una misura
  // vacua (lezione RED: check vacui su errore infrastrutturale).
  const r = sh('docker', ['exec', 'postgres', 'psql', '-U', 'primebrick', '-d', 'primebrick', '-Atc', sql]);
  assert.equal(r.status, 0, `psql fallito: ${r.out.slice(0, 160)}`);
  return r.stdout.trim();
}
function sleep(ms) { return new Promise((res) => setTimeout(res, ms)); }

// edge base — il brick non espone porte host: il cammino e' solo edge, come in produzione.
// Meccanismo PROVATO copiato verbatim da py-boilerplate-mirror.spec.mjs:65-72 —
// mai re-inventare la risoluzione (lezione sonda cookie W-UAT.1).
async function edgeBase() {
  for (const port of [3001, 3090]) {
    const r = sh('curl', ['-s', '-o', 'NUL', '-w', '%{http_code}', '--max-time', '3', `http://localhost:${port}/health`]);
    const code = (r.stdout ?? '').trim();
    if (code.startsWith('2') || code === '401' || code === '404') return `http://localhost:${port}`;
  }
  throw new Error('nessun edge lancelot vivo su localhost:3001 ne :3090');
}
async function http(method, url, { body, headers = {} } = {}) {
  const args = ['-s', '-w', '\n%{http_code}', '--max-time', '10', '-b', JAR, '-X', method];
  for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`);
  if (body !== undefined) {
    args.push('-H', 'content-type: application/json', '-d', JSON.stringify(body));
  }
  args.push(url);
  const r = sh('curl', args);
  const lines = r.stdout.trim().split('\n');
  const status = parseInt(lines.pop(), 10);
  return { status, body: lines.join('\n') };
}

// uuid deterministico atteso — mirror indipendente di sequenceBoundUuid
// (entity-decorators.ts:910): sha256("primebrick.sequence|<seed>") formattato
// v5-style. La spec lo computa da zero: mai copiato dal prodotto, mai hardcoded.
function expectedSeqUuid(seed) {
  const h = createHash('sha256').update(`primebrick.sequence|${seed}`, 'utf8').digest('hex');
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const SEQ_NAME = 'test_items.doc_number';
const SEQ_UUID = expectedSeqUuid(SEQ_NAME);

// ── 1: il binding esiste nella dichiarazione della classe ───────────────────
await check('entities.py: test_item dichiara doc_number sequence-bound con pattern documentale', async () => {
  const src = readFileSync(join(BRICK, 'src', 'py_boilerplate', 'entities.py'), 'utf8');
  const m = src.match(/doc_number[^=]*=\s*column\(([^)]*)\)/s);
  assert.ok(m, 'doc_number non dichiarato in TestItemEntity');
  assert.ok(m[1].includes('sequence'), `il binding sequence manca nella dichiarazione: ${m[1].slice(0, 120)}`);
});

// ── 2: la patch fisica esiste e il manifest la porta firmata ────────────────
await check('la patch test_items doc_number esiste in db-meta/patches e MANIFEST.json la porta con hash coerente', async () => {
  const files = readdirSync(join(BRICK, 'db-meta', 'patches'));
  const patch = files.find((f) => f.includes('doc_number'));
  assert.ok(patch, `nessuna patch doc_number in: ${files.join(', ')}`);
  const manifest = JSON.parse(readFileSync(join(BRICK, 'db-meta', 'MANIFEST.json'), 'utf8'));
  const key = patch.replace(/\.sql$/, '');
  assert.ok(manifest.patches[key], `il manifest non porta ${key} — re-sign mancante`);
  const text = readFileSync(join(BRICK, 'db-meta', 'patches', patch), 'utf8').replace(/\r\n/g, '\n');
  const hash = createHash('sha256').update(text, 'utf8').digest('hex');
  assert.equal(manifest.patches[key], hash, 'hash manifest diverso dal contenuto');
});

// ── 3: il fragment authored dichiara la colonna (superficie, mai i fatti derivati) ──
await check('test_item_meta.py: il fragment authored dichiara doc_number — e NON authora i fatti derivati', async () => {
  const src = readFileSync(join(BRICK, 'src', 'py_boilerplate', 'test_item_meta.py'), 'utf8');
  assert.ok(src.includes('"doc_number"') || src.includes("'doc_number'"), 'doc_number assente dal fragment authored');
  assert.ok(!/"system_generated"\s*:/.test(src) && !/'system_generated'\s*:/.test(src), 'il fragment authora system_generated — derivato, mai dichiarato a mano (la guardia costruzione lo rifiuterebbe al boot)');
});

// ── 4: restart — boot sano col verifier fail-closed ─────────────────────────
await check('restart boilerplate-py → boot sano (migrazione applicata, verifier accetta)', async () => {
  const r = sh('docker', ['restart', CTR]);
  assert.equal(r.status, 0, `restart: ${r.out.slice(0, 200)}`);
  let healthy = false;
  for (let i = 0; i < 30; i++) {
    const h = sh('docker', ['inspect', '-f', '{{.State.Health.Status}}', CTR]).stdout.trim();
    if (h === 'healthy') { healthy = true; break; }
    await sleep(2000);
  }
  assert.ok(healthy, 'il brick non diventa healthy entro 60s dal restart');
});

// ── 5: la colonna fisica esiste nel database ────────────────────────────────
await check('py_boilerplate.test_items porta la colonna doc_number varchar nullable', async () => {
  const row = psql("select data_type, is_nullable, character_maximum_length from information_schema.columns where table_schema='py_boilerplate' and table_name='test_items' and column_name='doc_number'");
  assert.ok(row.length > 0, 'colonna doc_number assente in py_boilerplate.test_items');
  const [dt, nullable] = row.split('|');
  assert.equal(dt, 'character varying', `tipo fisico ${dt} — atteso varchar`);
  assert.equal(nullable, 'YES', 'la colonna deve essere nullable — il sistema la riempie, mai il client obbligato');
});

// ── 6: login end-user reale attraverso l'edge ───────────────────────────────
let EDGE;
await check('attore e2e effimero mintato + login reale → cookie di sessione', async () => {
  EDGE = await edgeBase();
  const mint = spawnSync('bun', ['-e',
    `const m = await import("./src/e2e/helpers/test-users.ts"); const a = await m.createE2eWorkerAdminActor(${WORKER_IDX}); console.log(JSON.stringify(a));`],
    { encoding: 'utf8', cwd: FE_DIR, timeout: 60000 });
  assert.equal(mint.status, 0, `mint fallito: ${(mint.stderr ?? '').slice(0, 240)}`);
  const creds = JSON.parse((mint.stdout ?? '').trim().split('\n').pop());
  const login = sh('curl', ['-s', '-c', JAR, '-o', 'NUL', '-w', '%{http_code}', '--max-time', '8',
    '-H', 'content-type: application/json',
    '-d', JSON.stringify({ username: creds.username, password: creds.password }),
    `${EDGE}/api/v1/auth/login`]);
  assert.equal((login.stdout ?? '').trim(), '200', `login status ${(login.stdout ?? '').trim()}`);
});

// ── 7: LA MISURA CENTRALE — la meta servita porta il fatto sequence ─────────
await check('GET entities/test_item/meta: doc_number serve format:"sequence", system_generated, seq.uuid/name derivati byte-esatti', async () => {
  const r = await http('GET', `${EDGE}/svc/py_boilerplate/api/v1/entities/test_item/meta`);
  assert.equal(r.status, 200, `meta status ${r.status} — body: ${r.body.slice(0, 200)}`);
  const meta = JSON.parse(r.body);
  const col = (meta.columns ?? []).find((c) => c.key === 'doc_number');
  assert.ok(col, 'doc_number assente dalle colonne servite — la derivazione non emette nulla (IL GAP)');
  assert.equal(col.format, 'sequence', `format servito: ${col.format} — atteso "sequence" (column-constraints.ts:188-189)`);
  assert.equal(col.system_generated, true, `system_generated: ${col.system_generated} — atteso true (column-constraints.ts:191)`);
  assert.ok(col.seq, 'il blocco seq manca — atteso seq:{uuid,name} derivati');
  assert.equal(col.seq.name, SEQ_NAME, `seq.name: ${col.seq.name} — atteso ${SEQ_NAME}`);
  assert.equal(col.seq.uuid, SEQ_UUID, `seq.uuid: ${col.seq.uuid} — atteso deterministico ${SEQ_UUID}`);
});

// ── 8: la create che omette il campo riceve il numero governato ─────────────
let createdUuid = null;
let firstNumber = null;
await check('POST create omettendo doc_number → 201 e la riga porta un numero governato DOC-NNNNN', async () => {
  const r = await http('POST', `${EDGE}/svc/py_boilerplate/api/v1/entities/test_item`, {
    body: { entity: { name: `seqmeta-probe-${Date.now()}`, enabled: true } },
  });
  assert.equal(r.status, 201, `create status ${r.status} — body: ${r.body.slice(0, 240)}`);
  const payload = JSON.parse(r.body);
  const row = payload.entity ?? payload;
  createdUuid = row.uuid;
  assert.ok(row.doc_number, `doc_number assente nella riga creata — omissione non alloca: ${JSON.stringify(payload).slice(0, 200)}`);
  assert.match(row.doc_number, /^DOC-\d{5}$/, `doc_number "${row.doc_number}" non ha la forma pattern DOC-{seq:5}`);
  firstNumber = parseInt(row.doc_number.slice(4), 10);
});

// ── 9: la seconda omissione incrementa la serie ─────────────────────────────
let createdUuid2 = null;
await check('seconda create omittente → numero successivo nella stessa serie', async () => {
  const r = await http('POST', `${EDGE}/svc/py_boilerplate/api/v1/entities/test_item`, {
    body: { entity: { name: `seqmeta-probe2-${Date.now()}`, enabled: true } },
  });
  assert.equal(r.status, 201, `create status ${r.status}`);
  const payload2 = JSON.parse(r.body);
  const row = payload2.entity ?? payload2;
  createdUuid2 = row.uuid;
  assert.match(row.doc_number ?? '', /^DOC-\d{5}$/, `forma inattesa: ${row.doc_number}`);
  const n = parseInt(row.doc_number.slice(4), 10);
  assert.ok(n > firstNumber, `secondo numero ${n} non successivo al primo ${firstNumber} — la serie non incrementa`);
});

// ── 10: letterale raw rifiutato typed ───────────────────────────────────────
await check('POST con doc_number letterale raw → rifiuto typed (mai 201 — wire contract sequence)', async () => {
  const r = await http('POST', `${EDGE}/svc/py_boilerplate/api/v1/entities/test_item`, {
    body: { entity: { name: `seqmeta-literal-${Date.now()}`, enabled: true, doc_number: 'DOC-99999' } },
  });
  assert.notEqual(r.status, 201, `letterale accettato! status 201 — il wire contract e' violato (mai stringa libera)`);
  assert.ok(r.status === 400 || r.status === 422, `status ${r.status} — atteso rifiuto typed 400/422: ${r.body.slice(0, 200)}`);
});

// ── 11: update omettente — il valore persistito resta intoccato ─────────────
await check('PATCH/PUT update omettendo doc_number → il numero allocato resta invariato (mai riallocazione)', async () => {
  const before = psql(`select doc_number from py_boilerplate.test_items where uuid='${createdUuid}'`);
  assert.ok(before.length > 0, 'riga prova non trovata in db');
  const version = psql(`select version from py_boilerplate.test_items where uuid='${createdUuid}'`);
  const r = await http('PUT', `${EDGE}/svc/py_boilerplate/api/v1/entities/test_item/${createdUuid}`, {
    body: { entity: { note: 'update probe — doc_number omesso', version: parseInt(version, 10) } },
  });
  assert.ok(r.status === 200 || r.status === 204, `update status ${r.status} — body: ${r.body.slice(0, 200)}`);
  const after = psql(`select doc_number from py_boilerplate.test_items where uuid='${createdUuid}'`);
  assert.equal(after, before, `doc_number cambiato da update omettente: ${before} → ${after} — riallocazione vietata`);
});

// ── 12: pulizia — zero residui ──────────────────────────────────────────────
await check('pulizia: righe prova eliminate fisicamente, zero residui', async () => {
  // il brick NON espone purge per scope honesty (service_routes.py — le ops
  // senza implementazione non registrano route): la soft-delete via API e' la
  // superficie utente reale (misurata qui), la rimozione fisica via psql e'
  // igiene di misura dichiarata — MAI spacciata per cammino utente. La 404
  // NON e' accettabile: una delete che non cancella e' vacuita'.
  for (const u of [createdUuid, createdUuid2]) {
    if (!u) continue;
    const v = psql(`select version from py_boilerplate.test_items where uuid='${u}'`);
    const r = await http('DELETE', `${EDGE}/svc/py_boilerplate/api/v1/entities/test_item/${u}?version=${v}`);
    assert.ok(r.status === 200 || r.status === 204, `soft-delete ${u}: status ${r.status} — ${r.body.slice(0, 120)}`);
    const gone = psql(`select count(*) from py_boilerplate.test_items where uuid='${u}' and deleted_at is not null`);
    assert.equal(gone, '1', `la soft-delete non ha segnato la riga ${u}`);
  }
  psql("delete from py_boilerplate.test_items where name like 'seqmeta-%'");
  const left = psql("select count(*) from py_boilerplate.test_items where name like 'seqmeta-%'");
  assert.equal(left, '0', `righe prova residue: ${left}`);
  if (existsSync(JAR)) unlinkSync(JAR);
});

console.log(`\n=== esito: ${passed} ok, ${failed} falliti ===`);
process.exit(failed === 0 ? 0 : 1);
