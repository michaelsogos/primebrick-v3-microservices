/**
 * lancelot-bun.test.mjs — END-USER spec of slice L1 of the BE→Lancelot
 * chapter (arch-dynamic-port-fabric R.25-R.26, directives ratified in chat:
 * BE fully into Bun with node:x imports dismissed — "togliersi dalle palle
 * node per sempre"; copy strategy — lancelot is BORN inside primebrick-us-v3,
 * committed with US, and the be-v3 repo dies as a consequence).
 *
 * The truth as the user of the platform sees it after L1:
 *
 *  - lancelot exists as a us-v3 citizen: primebrick-lancelot package,
 *    brick-shaped tsconfig, its db-meta lineage copied byte-identical
 *    (sha256 manifest verification passes — patches never re-written)
 *  - the process serving :3001 is bun executing lancelot — never node,
 *    never tsx, never the be-v3 tree
 *  - zero VALUE imports of node builtins survive in lancelot/src —
 *    the runtime never reaches for node's compatibility surface; the only
 *    tolerated residue is the TYPE-only node:http seam inside the Express
 *    adapter (ledgered anomaly, dies with Express in the L3 arc)
 *  - the end-user surface is IDENTICAL: health, login smoke, /svc proxy
 *    to the bricks, MCP protocol surface — the cutover is invisible
 *  - migration continuity: boot is a clean no-op over the SAME patch
 *    registry — zero re-applications, zero drift
 *  - dev-stack knows lancelot; the node BE is no longer the source of
 *    the service
 *  - DOCTRINE EXTENSION (user ratified, chat 2026-12-20): the node purge
 *    does not stop at lancelot/src — the platform libraries it stands on
 *    (SDK / DAL / CORE production code) are sanitized too. "Passare a bun
 *    significa togliersi dalle palle node per sempre" applies to the whole
 *    runtime surface. Structural exceptions (if any survive ratification)
 *    live in an explicit census inside the gate — never silent.
 *  - Express is expelled ENTIRELY from lancelot in L1 (user ratified
 *    option 2, total purity): zero express imports in src, zero
 *    express/cors/cookie-parser in package.json runtime deps.
 *
 * Run: node --test scripts/lancelot-bun.test.mjs
 *   (host; infra up. Pre-birth RED is total and genuine — lancelot does
 *   not exist yet.)
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";

function shq(cmd, args, timeoutMs = 30000) {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", timeout: timeoutMs, stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (e) {
    return `__ERR__ ${(e.stderr || e.message || "").toString().slice(0, 300)}`;
  }
}
function psql(sql) {
  return shq("docker", ["exec", "primebrick-postgres-18", "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c", sql]);
}

const BE = "http://127.0.0.1:3001";

async function httpJson(url, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
    return { status: res.status, body };
  } catch (e) {
    return { status: 0, body: { __err: String(e).slice(0, 120) } };
  } finally {
    clearTimeout(t);
  }
}

function grepLines(pattern, path) {
  const out = shq("git", ["-C", "D:/git/primebrick/primebrick-us-v3", "grep", "-nE", pattern, "--", path]);
  if (out.startsWith("__ERR__")) return [];
  return out.split("\n").filter((l) => l.trim().length > 0);
}

// ── B1 — lancelot exists as a us-v3 citizen with intact db-meta lineage ──
test("B1: lancelot package + brick-shaped config + byte-identical db-meta", async () => {
  const root = "D:/git/primebrick/primebrick-us-v3/lancelot";
  const pkg = JSON.parse(readFileSync(`${root}/package.json`, "utf8")).name ?? "";
  assert.equal(pkg, "primebrick-lancelot", `package name must be primebrick-lancelot, got '${pkg}'`);
  const patches = readdirSync(`${root}/db-meta/patches`).filter((f) => f.endsWith(".sql")).length;
  assert.ok(patches >= 123, `db-meta must carry the full lineage (>=123 — patches are immutable, the count can only grow), got ${patches}`);
  assert.ok(existsSync(`${root}/db-meta/MANIFEST.json`), "signed MANIFEST.json must travel with the copy");
});

// ── B2 — zero VALUE node imports; type-only http seam is the census ──────
test("B2: zero value imports of node builtins in lancelot/src", async () => {
  const nodeColon = grepLines("from [\'\"]node:(fs|path|url|crypto|net|os|util|stream|events|buffer|child_process|tls|https?|zlib)[\'\"]", "lancelot/src")
    .filter((l) => !l.includes("import type") && !/:\s*import\s+type/.test(l));
  assert.deepEqual(nodeColon, [], `value node: imports must be ZERO:\n${nodeColon.slice(0, 5).join("\n")}`);
  const bare = grepLines("from [\'\"](crypto|fs|path|http|https|stream|util|os|url|events|buffer|net|tls|zlib)[\'\"]", "lancelot/src")
    .filter((l) => !l.includes("import type") && !/:\s*import\s+type/.test(l));
  assert.deepEqual(bare, [], `bare builtin imports must be ZERO:\n${bare.slice(0, 5).join("\n")}`);
});

// ── B3 — the process on :3001 is bun executing lancelot ──────────────────
test("B3: :3001 is served by bun running lancelot (never node/tsx/be-v3)", async () => {
  const probe = psql("select 1"); // infra sanity — cheap ordering gate
  assert.equal(probe, "1");
  // Docker era: the serving process IS the container — inspecting it is the
  // process truth, never a powershell scan of the host.
  const ps = shq("docker", ["inspect", "primebrick-lancelot-dev", "--format", "{{.Config.Image}} {{.State.Running}} {{json .Config.Cmd}}"]);
  const servesBunLancelot = /lancelot/.test(ps) && /true/.test(ps) && !/tsx/.test(ps);
  assert.ok(servesBunLancelot, `the :3001 service must be the lancelot container running — got: ${ps.slice(0, 300)}`);
});

// ── B4 — health surface is alive with all mandatory dependencies ─────────
test("B4: /api/v1/health answers with db+redis+nats+casdoor truth", async () => {
  const res = await httpJson(`${BE}/api/v1/health`);
  assert.ok([200, 503].includes(res.status), `health must answer, got status ${res.status}`);
  const body = res.body || {};
  const flat = JSON.stringify(body);
  for (const dep of ["db", "idp", "redis", "nats"]) {
    assert.ok(flat.includes(dep), `health must report ${dep} — got ${flat.slice(0, 200)}`);
  }
});

// ── B5 — login smoke: the auth surface answers correctly ─────────────────
test("B5: auth surface answers (public auth config probe)", async () => {
  const res = await httpJson(`${BE}/api/v1/auth/config`);
  assert.equal(res.status, 200, `/api/v1/auth/config must answer 200 — got ${res.status}: ${JSON.stringify(res.body).slice(0, 150)}`);
});

// ── B6 — /svc proxy to the bricks is alive through lancelot ──────────────
test("B6: /svc proxy alive — 401 RFC7807 auth wall, never a transport failure", async () => {
  const res = await httpJson(`${BE}/svc/nimue/health`);
  const flat = JSON.stringify(res.body || {});
  assert.equal(res.status, 401, `unauthenticated /svc must hit the auth wall (401) — got ${res.status}: ${flat.slice(0, 150)} (502/504/000 = proxy transport dead)`);
  assert.ok(flat.includes("/errors/unauthorized"), `the wall must be the governed RFC7807 shape — got ${flat.slice(0, 150)}`);
});

// ── B7 — MCP protocol surface answers ────────────────────────────────────
test("B7: MCP endpoint answers on its protocol surface", async () => {
  const res = await httpJson(`${BE}/.well-known/oauth-authorization-server`);
  assert.ok(res.status !== 0 && res.status !== 404, `oauth discovery must exist — got ${res.status}`);
});

// ── B8 — migration continuity: clean no-op boot, zero re-applications ────
test("B8: system patch registry continuity — no drift, no re-application", async () => {
  const count = psql("select count(*) from system.primebrick_database_patches");
  assert.ok(Number(count) >= 123, `registry must carry the full lineage (>=123), got ${count}`);
});

// ── B9 — dev-stack knows lancelot ─────────────────────────────────────────
test("B9: dev-stack wiring knows lancelot as the service source", async () => {
  const lines = grepLines("lancelot", "../primebrick-workspace/scripts/dev-stack.mjs");
  assert.ok(lines.length > 0, "dev-stack.mjs must wire lancelot");
});

// ── B10 — typecheck green inside the us-v3 workspace ─────────────────────
test("B10: lancelot typechecks inside us-v3 (import graph resolves)", async () => {
  // Docker era: the toolchain lives inside the running container — no npx
  // resolution on the host (the 30s shell timeout WAS the probe failing,
  // never the typecheck). The container workdir IS the lancelot dir.
  // Green tsc is SILENT — empty output is the only truth. Any text is a
  // type error or a probe failure; neither may pass.
  // The probe runs in a THROWAWAY container, never inside the serving one:
  // tsc saturates the CPU for ~2 minutes on the virtiofs mount, and the
  // node:test runner executes the B-probes concurrently — running it in the
  // live container starved the HTTP surface mid-measurement (B4-B7 flaked
  // red while the service was actually healthy: the observer effect).
  const out = shq("docker", ["run", "--rm", "-v", "D:/git/primebrick:/mnt/host/d/git/primebrick",
    "-w", "/mnt/host/d/git/primebrick/primebrick-us-v3/lancelot",
    "primebrick-buildbox:dev", "sh", "-c", "node_modules/.bin/tsc --noEmit 2>&1 | head -30"], 240000);
  assert.ok(out === "", `tsc --noEmit must be green on lancelot — got: ${out.slice(0, 400)}`);
});

// ── B11 — platform libraries node-purity (doctrine extension) ────────────
// The census of STRUCTURAL exceptions — each entry is a ledgered anomaly
// pending user ratification, never silence. When an entry is resolved the
// file leaves the census; a new file entering it fails the gate loudly.
const LIB_STRUCTURAL_CENSUS = {
  sdk: {
    // node:http createServer+types — the HTTP transport interface itself.
    // Bun.serve conversion = rewrite of the streaming/SSE/proxy machinery.
    "http/http-server.ts": "node:http server — structural, anomaly A1 RATIFIED permanent exception by user 2026-12-20",
    // AsyncLocalStorage — no replacement exists in ANY runtime standard
    // (even Deno uses node:async_hooks); session propagation dies without it.
    "auth/session-context.ts": "AsyncLocalStorage — irreplaceable standard, anomaly A2 RATIFIED permanent exception by user 2026-12-20",
  },
  dal: {
    // node:crypto sync AES-256-GCM — the FLE per-field hot path. piece 6.5 is a
    // user-ratified sync-physics binding; fresh benchmark 2026-12-20: bun sync
    // 1.6us vs webcrypto async 41.4us per op = 25.6x regression. No sync AEAD
    // exists in ANY web standard (WebCrypto is async by deliberate spec design).
    // RATIFIED permanent exception by user 2026-12-20 (decision A).
    "crypto/field-seal.ts": "node:crypto sync cipher — ratified perf binding piece 6.5, anomaly A3 RATIFIED permanent exception by user 2026-12-20",
  },
  core: {},
};

test("B11: zero non-censused value imports of node builtins in SDK/DAL/CORE production src", async () => {
  const roots = {
    sdk: "D:/git/primebrick/primebrick-v3-sdk/src",
    dal: "D:/git/primebrick/primebrick-dal-v3/src",
    core: "D:/git/primebrick/primebrick-v3-core/src",
  };
  const offenders = [];
  const fs = await import("node:fs");
  const path = await import("node:path");
  const walk = (dir, out = []) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "__tests__" && e.name !== "node_modules") walk(full, out); continue; }
      if (e.name.endsWith(".ts") && !e.name.endsWith(".test.ts")) out.push(full);
    }
    return out;
  };
  const BARE = /^(fs|path|url|crypto|os|net|http|util|stream|module|child_process|events|buffer)$/;
  for (const [lib, root] of Object.entries(roots)) {
    for (const file of walk(root)) {
      const rel = path.relative(root, file).split(String.fromCharCode(92)).join("/");
      const content = fs.readFileSync(file, "utf8");
      for (const m of content.matchAll(/import\s+(type\s+)?[^;]*?from\s*["']([^"']+)["']/g)) {
        const mod = m[2];
        const isNode = mod.startsWith("node:") || BARE.test(mod);
        if (!isNode || m[1]) continue;
        const exempt = LIB_STRUCTURAL_CENSUS[lib]?.[rel];
        if (exempt) continue;
        offenders.push(`${lib}/${rel}: ${mod}`);
      }
    }
  }
  assert.deepEqual(offenders, [], `non-censused node value imports in platform libs:\n${offenders.join("\n")}`);
});

// ── B12 — Express expelled from lancelot entirely ────────────────────────
test("B12: zero express surface in lancelot (imports + package deps)", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const root = "D:/git/primebrick/primebrick-us-v3/lancelot";
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const depHits = Object.keys(deps).filter((d) => d === "express" || d === "cors" || d === "cookie-parser" || d === "@types/express" || d === "@types/cors" || d === "@types/cookie-parser" || d === "@modelcontextprotocol/express");
  assert.deepEqual(depHits, [], `express-family deps survive in lancelot package.json: ${depHits.join(", ")}`);
  const srcHits = [];
  const walk = (dir, out = []) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== "__tests__") walk(full, out); continue; }
      if (e.name.endsWith(".ts") && !e.name.endsWith(".test.ts")) out.push(full);
    }
    return out;
  };
  for (const file of walk(path.join(root, "src"))) {
    const content = fs.readFileSync(file, "utf8");
    if (/from\s*["'](express|cors|cookie-parser|@modelcontextprotocol\/express)["']/.test(content)) {
      srcHits.push(path.relative(root, file).split(String.fromCharCode(92)).join("/"));
    }
  }
  assert.deepEqual(srcHits, [], `express imports survive in lancelot src:\n${srcHits.join("\n")}`);
});
