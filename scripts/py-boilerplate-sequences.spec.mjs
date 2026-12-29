// py-boilerplate-sequences.spec.mjs — W-SEQ.1: il py_boilerplate python porta la patch sequences.
//
// Contratto end-user: il brick python clonato dal py_boilerplate possiede la numerazione
// sequenziale documenti come ogni altro cittadino della flotta — la tabella sequences
// nasce al boot, il ledger delle migrazioni la registra applicata, lo sweep orario
// gira pulito (prova positiva, mai assenza-di-errore), e il runtime alloca numeri veri.
//
// Misura contro lo stack dev reale: il brick lane boilerplate-py monta i sorgenti live —
// il restart raccoglie la patch nuova senza rebuild. Uso: node scripts/py-boilerplate-sequences.spec.mjs

import { execFileSync, spawnSync } from 'node:child_process';
import assert from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const BRICK = join(HERE, '..', 'py-boilerplate');
const CTR = 'boilerplate-py';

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
  const r = sh('docker', ['exec', 'postgres', 'psql', '-U', 'primebrick', '-d', 'primebrick', '-Atc', sql]);
  return r.stdout.trim();
}

// ── 1: la patch esiste nel clone-source ─────────────────────────────────────
await check('la patch sequences esiste in py-boilerplate/db-meta/patches', async () => {
  const files = readdirSync(join(BRICK, 'db-meta', 'patches'));
  assert.ok(files.some((f) => f.includes('sequences')), `nessuna patch sequences in: ${files.join(', ')}`);
});

// ── 2: il manifest firmato la porta, hash coerente (EOL-normalized) ─────────
await check('MANIFEST.json porta la patch con hash sha256 EOL-normalized coerente', async () => {
  const files = readdirSync(join(BRICK, 'db-meta', 'patches'));
  const patch = files.find((f) => f.includes('sequences'));
  assert.ok(patch, 'patch assente');
  const manifest = JSON.parse(readFileSync(join(BRICK, 'db-meta', 'MANIFEST.json'), 'utf8'));
  const key = patch.replace(/\.sql$/, '');
  assert.ok(manifest.patches[key], `il manifest non porta ${key}`);
  // la hash chain del motore: sha256 del testo EOL-normalized (CRLF==LF) — la
  // stessa normalizzazione che il verifier fail-closed del boot applica.
  const text = readFileSync(join(BRICK, 'db-meta', 'patches', patch), 'utf8').replace(/\r\n/g, '\n');
  const hash = createHash('sha256').update(text, 'utf8').digest('hex');
  assert.equal(manifest.patches[key], hash, 'hash manifest diverso dal contenuto — re-sign mancante o stantio');
});

// timestamp del restart — il check sweep misura solo le righe POSTERIORI:
// docker logs interleava stdout/stderr fuori ordine cronologico (lezione
// rs-lane), quindi l'ordine delle righe non e' una prova — i timestamp si.
let restartAt = null;

// ── 3: restart del brick — il verifier fail-closed accetta e il boot e' sano ─
await check('restart boilerplate-py → boot sano (il verifier del manifest accetta la patch)', async () => {
  restartAt = new Date(Date.now() - 2000); // margine: il fire-at-boot segue di secondi
  const r = sh('docker', ['restart', CTR]);
  assert.equal(r.status, 0, `restart: ${r.out.slice(0, 200)}`);
  let healthy = false;
  for (let i = 0; i < 30; i++) {
    const h = sh('docker', ['inspect', '-f', '{{.State.Health.Status}}', CTR]).stdout.trim();
    if (h === 'healthy') { healthy = true; break; }
    await new Promise((res) => setTimeout(res, 2000));
  }
  assert.ok(healthy, "il brick non e' diventato healthy entro 60s dal restart");
});

// ── 4: le tabelle nascono con la forma chiave ────────────────────────────────
await check('sequences, sequence_counters, sequences_audit esistono in schema py_boilerplate con colonne chiave', async () => {
  const tables = psql("select table_name from information_schema.tables where table_schema='py_boilerplate'");
  for (const t of ['sequences', 'sequence_counters', 'sequences_audit']) {
    assert.ok(tables.split('\n').includes(t), `tabella ${t} mancante — presenti: ${tables}`);
  }
  const cols = psql("select column_name from information_schema.columns where table_schema='py_boilerplate' and table_name='sequences'");
  for (const c of ['uuid', 'name', 'pattern', 'step', 'start', 'revive_every', 'binding_key']) {
    assert.ok(cols.split('\n').includes(c), `colonna sequences.${c} mancante`);
  }
  const ccols = psql("select column_name from information_schema.columns where table_schema='py_boilerplate' and table_name='sequence_counters'");
  for (const c of ['sequence_uuid', 'period_key', 'partition_key', 'counter']) {
    assert.ok(ccols.split('\n').includes(c), `colonna sequence_counters.${c} mancante`);
  }
});

// ── 5: il ledger registra la patch applicata, firmata dev-python-bricks ─────
await check('primebrick_database_patches: la patch sequences python e` applied, mai failed', async () => {
  const rows = psql("select patch_name||'|'||status from py_boilerplate.primebrick_database_patches where patch_name like '%sequences%' and patch_name not like '20261223%'");
  assert.ok(rows.length > 0, 'nessuna riga ledger per la patch sequences python');
  assert.ok(/sequences\|applied/.test(rows), `stato non applied: ${rows}`);
});

// ── 6: PROVA POSITIVA — lo sweep gira: done presente, failed assente ────────
await check('sweep post-restart: ultimo esito "sequence-revive sweep executed" — il sintomo e` morto in stato stazionario', async () => {
  // la verita' end-user: dal restart in poi lo sweep gira pulito. Le righe si
  // filtrano per timestamp (mai per posizione — gli stream si interleavano):
  // serve almeno un executed post-restart e zero failed post-restart.
  const ansi = /\[[0-9;]*m/g;
  let sweepLines = [];
  for (let i = 0; i < 20; i++) {
    const logs = sh('docker', ['logs', '--since', '15m', CTR]).out.replace(ansi, '');
    sweepLines = logs.split('\n')
      .filter((l) => l.includes('sequence-revive sweep'))
      .map((l) => {
        const m = l.match(/^(20\d\d-\d\d-\d\dT[\d:.]+Z?)/);
        return { ts: m ? new Date(m[1].length === 25 || m[1].endsWith('Z') ? m[1] : m[1] + 'Z') : null, executed: l.includes('sweep executed'), failed: l.includes('sweep failed'), raw: l };
      })
      .filter((e) => e.ts && e.ts >= restartAt);
    if (sweepLines.some((e) => e.executed)) break;
    await new Promise((res) => setTimeout(res, 2000));
  }
  assert.ok(sweepLines.some((e) => e.executed), 'prova positiva assente: nessuno sweep executed dal restart — la tabella non viene letta');
  const failedAfter = sweepLines.filter((e) => e.failed);
  assert.equal(failedAfter.length, 0, `sweep failed ancora vivo post-restart: ${failedAfter[0]?.raw.slice(-140)}`);
});

// ── 7: il runtime alloca numeri veri — la feature end-user ──────────────────
await check('sequence_allocate_on alloca un contatore reale attraverso il runtime python in-container', async () => {
  // nel container lane le librerie prodotto vivono nel mount virtiofs della
  // lane (non in /libs — quella e' la forma UAT vendored): il bootstrap del
  // brick le risolve relativamente, la sonda replica lo stesso percorso.
  const LANE = '/mnt/host/d/git/primebrick/_lanes/py';
  const probe = [
    'import os, sys',
    `sys.path.insert(0, "${LANE}/primebrick-v3-dal-py/src")`,
    `sys.path.insert(0, "${LANE}/primebrick-v3-core-py/src")`,
    'from types import SimpleNamespace',
    'import psycopg',
    'from primebrick_dal.sequence_runtime import sequence_allocate_on',
    'conn = psycopg.connect(os.environ["DATABASE_URL"])',
    'meta = SimpleNamespace(schema="py_boilerplate")',
    'row = sequence_allocate_on(conn, meta, sequence_uuid="11111111-1111-1111-1111-111111111111", period_key="", partition_key="", count=3, step=1, start=1, actor="spec")',
    'conn.commit()  # psycopg non e` autocommit — senza commit la claim muore col processo',
    'print("ALLOC_OK", row)',
  ].join('\n');
  const r = sh('docker', ['exec', CTR, 'python', '-c', probe]);
  assert.equal(r.status, 0, `allocazione fallita: ${r.out.slice(0, 400)}`);
  // prova non vacua: il contatore consumato e` leggibile nel database —
  // la riga sequence_counters esiste per la sequenza di misura
  const row = psql("select counter from py_boilerplate.sequence_counters where sequence_uuid='11111111-1111-1111-1111-111111111111'");
  assert.ok(row.length > 0 && Number(row) >= 4, `contatore non consumato come atteso (start 1 + 3 step): '${row}'`);
  // zero residui: la riga di misura non resta nel database condiviso — la
  // prossima corsa riparte deterministica dallo stesso stato.
  psql("delete from py_boilerplate.sequence_counters where sequence_uuid='11111111-1111-1111-1111-111111111111'");
});

console.log(`\n=== esito: ${passed} ok, ${failed} falliti ===`);
if (failed) process.exit(1);
console.log('sequences nel py_boilerplate python: PROVATO');
