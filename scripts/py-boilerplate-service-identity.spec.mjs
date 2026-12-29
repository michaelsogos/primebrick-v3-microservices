#!/usr/bin/env node
/**
 * py-boilerplate-service-identity.spec.mjs — end-user truth of the rename
 * wave (fix-py-boilerplate-service-identity.md, user directive 2026-12-29):
 * the python brick is a DISTINCT citizen in the fleet, never half of a
 * collision. What the user can observe, measurably:
 *
 *   1. REGISTRY: exactly one ONLINE row with code `py_boilerplate` — the
 *      pure snake_code (dashes are rejected at enrollment, README clone
 *      step 2) — and the old python lane instance no longer online under
 *      the colliding `boilerplate` code.
 *   2. SCHEMA: `py_boilerplate` exists in the dev database with its entities
 *      tables and its own migration registry — all patches applied, zero
 *      failed (the renamed identity migrates fresh, doctrine patch_registry
 *      per-schema).
 *   3. NAV: the registry endpoints payload carries routes under
 *      `/system/py_boilerplate/...` — the FE auto-derives pages from this.
 *   4. TRANSLATIONS: label keys `py_boilerplate.*` seeded in the brick-local
 *      translations table — the launcher resolves them.
 *   5. HEALTH: the brick answers 200 intra-fabric shape on its dev port.
 *   6. PIN through the edge: `/svc/py_boilerplate/health` pinned to the
 *      instance answers with THAT instance identity — the routing surface
 *      treats the new code as a first-class service.
 *
 * Environment: the dev lane brick (container on primebrick-infra-net) —
 * the same surface the browser proof uses. Ephemeral measurement load:
 * nothing but the e2e actor mint, destroyed in-run.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { unlinkSync, existsSync } from "node:fs";

const EDGE = "http://localhost:3001";
const JAR = `identityspec-cookies-${process.pid}.txt`;

function psql(sql) {
  const r = spawnSync("docker", ["exec", "postgres", "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c", sql], { encoding: "utf8", timeout: 20000 });
  return (r.stdout ?? "").trim();
}
async function httpGet(url, headers = {}) {
  const args = ["-s", "-b", JAR, "-w", "\n%{http_code}", "--max-time", "8"];
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === "cookie") continue;
    args.push("-H", `${k}: ${v}`);
  }
  args.push(url);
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

const results = { total: 0 };
try {
  // ── attore e2e per la prova pin attraverso l'edge ──────────────────────
  const WORKER_IDX = 79;
  const FE_DIR = process.env.FE_V3_DIR ?? "D:/git/primebrick/primebrick-fe-v3";
  const mint = spawnSync("bun", ["-e",
    `const m = await import("./src/e2e/helpers/test-users.ts"); const a = await m.createE2eWorkerAdminActor(${WORKER_IDX}); console.log(JSON.stringify(a));`],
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

  // ── 1. registry ────────────────────────────────────────────────────────
  let IID = "";
  await check("registry: esattamente una riga ONLINE con codice puro py_boilerplate", async () => {
    const rows = psql("select instance_id from service_registry where code='py_boilerplate' and status='online'").split("\n").filter(Boolean);
    assert.equal(rows.length, 1, `righe online py_boilerplate: ${rows.length} — attesa 1 (rows: ${rows.join(",") || "nessuna"})`);
    IID = rows[0];
  });
  await check("registry: zero istanze lane python online sotto il vecchio codice collisione", async () => {
    const rows = psql("select instance_id from service_registry where code='boilerplate' and status='online' and instance_id like '%py%'").split("\n").filter(Boolean);
    assert.equal(rows.length, 0, `istanze python ancora online come 'boilerplate': ${rows.join(",")}`);
  });

  // ── 2. schema ──────────────────────────────────────────────────────────
  await check("schema py_boilerplate esiste con le tabelle entita' del brick", async () => {
    const tables = psql("select table_name from information_schema.tables where table_schema='py_boilerplate' order by table_name").split("\n").filter(Boolean);
    for (const t of ["test_items", "test_customers", "translations", "config_entries"]) {
      assert.ok(tables.includes(t), `tabella ${t} assente in py_boilerplate (presenti: ${tables.slice(0, 10).join(",")})`);
    }
  });
  await check("migrazioni: registry per-schema con tutte le patch APPLIED e zero failed", async () => {
    const failed_ = psql("select count(*) from py_boilerplate.primebrick_database_patches where status not in ('applied','resolved_manual')");
    assert.equal(failed_, "0", `patch non applicate: ${failed_}`);
    const applied = parseInt(psql("select count(*) from py_boilerplate.primebrick_database_patches where status='applied'"), 10);
    assert.ok(applied >= 15, `patch applicate ${applied} < 15 — migration incompleta`);
  });

  // ── 3. nav ─────────────────────────────────────────────────────────────
  await check("nav payload: routes sotto /system/py_boilerplate/ — il FE auto-deriva da qui", async () => {
    const nav = psql("select endpoints::text from service_registry where code='py_boilerplate' and status='online'");
    assert.ok(nav.includes("/system/py_boilerplate/test_items"), `route list mancante nel nav — payload: ${nav.slice(0, 300)}`);
    assert.ok(!nav.includes('"/system/boilerplate/test_items"'), `vecchia route ancora presente nel nav`);
  });

  // ── 4. translations ────────────────────────────────────────────────────
  await check("translations: chiavi py_boilerplate.* seedate in piu' lingue", async () => {
    const n = parseInt(psql("select count(*) from py_boilerplate.translations where key like 'py_boilerplate.%'"), 10);
    assert.ok(n >= 8, `chiavi py_boilerplate.* trovate: ${n} — attese almeno 8 (nav+form multilingua)`);
  });

  // ── 5. health ──────────────────────────────────────────────────────────
  // (lane bricks never publish ports on the host — "3020/tcp": null by
  // construction; the end-user health surface is the fabric edge, which is
  // also the proof the edge routing table knows the new service code)
  await check("health: l'edge risolve il codice py_boilerplate — /svc unpinned risponde 200", async () => {
    const r = await httpGet(`${EDGE}/svc/py_boilerplate/health`);
    assert.equal(r.status, 200, `health via edge status ${r.status} — body: ${r.body.slice(0, 160)}`);
    const body = JSON.parse(r.body);
    assert.equal(body.instance_id, IID, `istanza servita ${body.instance_id} != registrata ${IID}`);
  });

  // ── 6. pin through edge ────────────────────────────────────────────────
  if (hasActor && IID) {
    await check("pin end-to-end: /svc/py_boilerplate/health pinnato risponde con l'identita' esatta dell'istanza", async () => {
      for (const attempt of [1, 2]) {
        const r = await httpGet(`${EDGE}/svc/py_boilerplate/health`, { "x-pb-instance-pin": IID });
        assert.equal(r.status, 200, `tentativo ${attempt}: status ${r.status} — body: ${r.body.slice(0, 160)}`);
        assert.equal(JSON.parse(r.body).instance_id, IID, `tentativo ${attempt}: servito da altra istanza — il pin non instrada`);
      }
    });
  } else {
    await check("pin end-to-end: /svc/py_boilerplate/health pinnato risponde con l'identita' esatta dell'istanza", async () => {
      throw new Error(`prerequisito attore e2e fallito (mint/login) — la misura pin non puo' essere skippata silenziosamente`);
    });
  }

  results.total = passed + failed;
} finally {
  if (existsSync(JAR)) try { unlinkSync(JAR); } catch { /* ephemeral */ }
}

console.log(`\n=== esito: ${passed} ok, ${failed} falliti ===`);
process.exit(failed ? 1 : 0);
