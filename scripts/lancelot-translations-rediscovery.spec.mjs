#!/usr/bin/env node
/**
 * lancelot-translations-rediscovery.spec.mjs — end-user truth of the fix
 * wave (fix-lancelot-translations-rediscovery.md, user choice "1" 2026-12-29):
 * when a NEW service registers while lancelot is running, its translations
 * resolve LIVE — the user never waits for a gateway restart to see labels.
 *
 * What the user can observe, measurably:
 *
 *   1. A service that appears in the fleet (registry row online + schema +
 *      seeded keys — the exact post-registration state a real brick leaves)
 *      has its translation dict served through the edge IMMEDIATELY, in the
 *      same lancelot process that was already running.
 *   2. Regression guard: modules that resolved before keep resolving.
 *
 * Method honesty: the probe forces the worst case deterministically — it
 * memoizes the discovery map FIRST (querying an existing module), THEN
 * inserts the probe rows, THEN queries the probe module. The bug window is
 * exactly "memo exists ∧ service is newer than memo". The insert simulates
 * the post-registration database state byte-for-byte; the measure is taken
 * on the same HTTP surface the browser consumes, with an e2e actor.
 *
 * Ephemeral measurement load: probe schema/row and the e2e actor mint,
 * destroyed in-run (finally, idempotent).
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { unlinkSync, existsSync } from "node:fs";

const EDGE = "http://localhost:3001";
const JAR = `rediscoveryspec-cookies-${process.pid}.txt`;
const PROBE = "zzspecprobe";

function psql(sql) {
  const r = spawnSync("docker", ["exec", "postgres", "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c", sql], { encoding: "utf8", timeout: 20000 });
  return (r.stdout ?? "").trim();
}
function httpGet(url) {
  const args = ["-s", "-b", JAR, "-w", "\n%{http_code}", "--max-time", "8", url];
  const r = spawnSync("curl", args, { encoding: "utf8", timeout: 12000 });
  const out = (r.stdout ?? "").trim();
  const idx = out.lastIndexOf("\n");
  return { status: parseInt(out.slice(idx + 1), 10), body: out.slice(0, idx) };
}

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log(`  ok ${passed + failed}. ${name}`); }
  catch (e) { failed++; console.error(`  FAIL ${name}\n    ${String(e.message).split("\n").slice(0, 4).join("\n    ")}`); }
}

function cleanup() {
  try { psql(`DELETE FROM service_registry WHERE code='${PROBE}';`); } catch {}
  try { psql(`DROP SCHEMA IF EXISTS ${PROBE} CASCADE;`); } catch {}
  try { if (existsSync(JAR)) unlinkSync(JAR); } catch {}
}

try {
  // ── attore e2e ─────────────────────────────────────────────────────────
  const FE_DIR = process.env.FE_V3_DIR ?? "D:/git/primebrick/primebrick-fe-v3";
  const mint = spawnSync("bun", ["-e",
    `const m = await import("./src/e2e/helpers/test-users.ts"); const a = await m.createE2eWorkerAdminActor(83); console.log(JSON.stringify(a));`],
    { encoding: "utf8", cwd: FE_DIR, timeout: 60000 });
  let hasActor = mint.status === 0;
  if (hasActor) {
    const creds = JSON.parse((mint.stdout ?? "").trim().split("\n").pop());
    const login = spawnSync("curl", ["-s", "-c", JAR, "-o", "NUL", "-w", "%{http_code}", "--max-time", "8",
      "-H", "Content-Type: application/json",
      "-d", JSON.stringify({ username: creds.username, password: creds.password }),
      `${EDGE}/api/v1/auth/login`], { encoding: "utf8" });
    hasActor = (login.stdout ?? "").trim() === "200";
  }

  await check("attore e2e autenticato attraverso l'edge", async () => {
    assert.equal(hasActor, true, "mint o login falliti — la misura sarebbe vacua");
  });

  // ── 1. regression guard PRE-PROBE: forza la memoization della mappa ────
  //    (questo e' il setup deterministico del worst case, non un check) ───
  const pre = httpGet(`${EDGE}/api/v1/system/translations/py_boilerplate/it-IT`);
  await check("pre-condizione: modulo esistente risolve (memoization forzata)", async () => {
    assert.equal(pre.status, 200, `atteso 200, trovato ${pre.status}: ${pre.body.slice(0, 120)}`);
  });

  // ── probe: lo stato post-registrazione esatto di un brick nuovo ────────
  psql(`DROP SCHEMA IF EXISTS ${PROBE} CASCADE; DELETE FROM service_registry WHERE code='${PROBE}';`);
  psql(`CREATE SCHEMA ${PROBE};
        CREATE TABLE ${PROBE}.translations (LIKE py_boilerplate.translations INCLUDING ALL);
        INSERT INTO ${PROBE}.translations (key, language, value, created_by, updated_by) VALUES ('${PROBE}.probe.key','it-IT','risoluzione-live','spec','spec');`);
  psql(`INSERT INTO service_registry (code, base_url, endpoints, created_by, updated_by, name, status, is_enabled, is_reserved, schemas, part_of, instance_id)
        SELECT '${PROBE}', base_url, endpoints, 'spec', 'spec', '${PROBE}', 'online', is_enabled, is_reserved, '{${PROBE}}', 'system', '${PROBE}-spec' FROM service_registry WHERE code='py_boilerplate' LIMIT 1;`);

  // ── 2. LA MISURA: il modulo nuovo risolve SENZA restart lancelot ───────
  const probeRes = httpGet(`${EDGE}/api/v1/system/translations/${PROBE}/it-IT`);
  await check("servizio registrato a lancelot acceso: dizionario servito live (mai restart)", async () => {
    assert.equal(probeRes.status, 200, `atteso 200, trovato ${probeRes.status}: ${probeRes.body.slice(0, 160)}`);
    const dict = JSON.parse(probeRes.body);
    assert.equal(dict[`${PROBE}.probe.key`], "risoluzione-live", "contenuto dizionario errato");
  });

  // ── 3. regressione: i moduli pre-esistenti continuano a risolvere ──────
  const post = httpGet(`${EDGE}/api/v1/system/translations/py_boilerplate/it-IT`);
  await check("regressione zero: il modulo pre-esistente risolve ancora", async () => {
    assert.equal(post.status, 200, `atteso 200, trovato ${post.status}`);
  });
} finally {
  cleanup();
}

console.log(`\n${failed === 0 ? "GREEN" : "RED"} — passed ${passed}, failed ${failed}`);
process.exit(failed === 0 ? 0 : 1);
