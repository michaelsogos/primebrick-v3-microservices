#!/usr/bin/env node
/**
 * py-release-loop.spec.mjs — executable definition of the python release
 * loop (W-REL.1). The end-user here is the RELEASE OPERATOR: the loop must
 * let them close release/3.0.0 in a python repo governed, tag it, and have
 * CI publish to PyPI — with the same contract the TS libraries already keep.
 *
 * Every check measures behavior or bytes, never intentions:
 *   1. version-sync exists per repo and WRITES the pyproject version from
 *      the release branch name — measured in a scratch git repo, not on paper
 *   2. gitflow resolves pyproject.toml as the version sentinel in a repo
 *      with no package.json — auto-detection, never per-clone human config
 *   3. release workflows exist ×3 with the production contract: tag trigger,
 *      OIDC id-token permission, pinned publish action, invariant verify
 *   4. release-chain carries the python chain in dependency order with a
 *      python-shaped per-repo strategy
 *   5. pyproject metadata is production-grade for the public PyPI page
 *      (classifiers, license, urls) in all three libs
 *
 * Exit 1 when anything is missing — RED until the wave lands.
 */
import { execSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const LANEPY = "D:/git/primebrick/_lanes/py";
const REPOS = ["primebrick-v3-core-py", "primebrick-v3-dal-py", "primebrick-v3-sdk-py"];
const SDKTS = "D:/git/primebrick/primebrick-v3-sdk";

let pass = 0, fail = 0;
const failures = [];
function check(name, fn) {
  try {
    const r = fn();
    if (r === true) { pass++; console.log(`PASS ${name}`); }
    else { fail++; failures.push(name); console.log(`FAIL ${name}: ${r}`); }
  } catch (e) { fail++; failures.push(name); console.log(`FAIL ${name}: ${String(e.message ?? e).slice(0, 160)}`); }
}

// ── 1 VERSION-SYNC — exists per repo and writes the truth ────────────────
check("VERSION-SYNC i tre repo portano scripts/version-sync.mjs funzionante", () => {
  const missing = REPOS.filter((r) => !existsSync(join(LANEPY, r, "scripts", "version-sync.mjs")));
  if (missing.length) return `assente in: ${missing.join(", ")}`;
  // behavioral proof: scratch repo on a release branch → script writes 9.9.9
  const scratch = join(tmpdir(), `vsync-probe-${Date.now()}`);
  mkdirSync(scratch, { recursive: true });
  try {
    execSync("git init -q", { cwd: scratch });
    execSync("git checkout -q -b release/9.9.9", { cwd: scratch });
    writeFileSync(join(scratch, "pyproject.toml"), '[project]\nname = "probe"\nversion = "0.1.0"\n');
    const script = join(LANEPY, REPOS[0], "scripts", "version-sync.mjs");
    const r = spawnSync("node", [script], { cwd: scratch, encoding: "utf8" });
    if (r.status !== 0) return `script exit ${r.status}: ${(r.stderr ?? "").slice(0, 120)}`;
    const written = readFileSync(join(scratch, "pyproject.toml"), "utf8");
    if (!/^version = "9\.9\.9"$/m.test(written)) return `pyproject non aggiornato: ${written.slice(0, 90)}`;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return true;
});

// ── 2 GITFLOW AUTO-DETECT — pyproject resolved without package.json ──────
check("GITFLOW auto-detection: pyproject.toml risolto come sentinel senza config né package.json", () => {
  const src = readFileSync(join(SDKTS, "tools", "gitflow.ts"), "utf8");
  // the resolution must not depend on git config alone: an auto-detect
  // fallback chain must exist in the tool bytes (config wins, then
  // package.json, then pyproject.toml detection)
  const versionLine = src.match(/primebrick\.versionfile[^\n]*/);
  if (!versionLine) return "risoluzione versionfile non trovata in gitflow.ts";
  const region = src.slice(src.indexOf("primebrick.versionfile"), src.indexOf("primebrick.versionfile") + 700);
  if (!/pyproject\.toml/.test(region)) return "la fallback chain non menziona pyproject.toml vicino alla risoluzione";
  if (!/package\.json/.test(region)) return "la fallback chain non preserva package.json";
  return true;
});

// ── 3 RELEASE WORKFLOWS — production contract in all three repos ─────────
check("WORKFLOWS release.yml ×3: tag trigger, OIDC, publish action pinnata, invariant verify", () => {
  const bad = [];
  for (const r of REPOS) {
    const p = join(LANEPY, r, ".github", "workflows", "release.yml");
    if (!existsSync(p)) { bad.push(`${r}: assente`); continue; }
    const y = readFileSync(p, "utf8");
    if (!/tags:\s*\n\s*-?\s*["']?\[?0-9\]/.test(y) && !/\[0-9\]\+\.\[0-9\]/.test(y) && !/"[0-9]+\./.test(y)) bad.push(`${r}: tag trigger assente`);
    if (!/id-token:\s*write/.test(y)) bad.push(`${r}: OIDC id-token assente`);
    if (!/pypa\/gh-action-pypi-publish@[a-f0-9]{40}|pypa\/gh-action-pypi-publish@release\/v1/.test(y)) bad.push(`${r}: publish action non pinnata`);
    if (!/verify/i.test(y) || !/version/i.test(y) || !/invariant/i.test(y)) bad.push(`${r}: invariant verify assente`);
    // sha256 repos (GitHub public preview 2026-12 — the python repos are born
    // sha256): actions/checkout only learned --object-format=sha256 after v4
    // (upstream PR #2439, merged 2026-06-01, absent from the v4 tag — measured
    // compare diverged/behind-3). A v4-or-lower pin means the Checkout step
    // dies before everything else — measured failure of the first 3.0.0 runs.
    if (/actions\/checkout@v[1-4]\b/.test(y)) bad.push(`${r}: checkout v4-incompatibile-sha256`);
    if (!/actions\/checkout@[a-f0-9]{40}/.test(y)) bad.push(`${r}: checkout non sha-pinnato`);
  }
  return bad.length === 0 ? true : bad.slice(0, 3).join(" | ");
});

// ── 4 RELEASE-CHAIN — python entries in dependency order ─────────────────
check("CHAIN release-chain.ts porta i tre repo python in ordine di dipendenza", () => {
  const src = readFileSync(join(SDKTS, "tools", "release-chain.ts"), "utf8");
  for (const repo of REPOS) {
    if (!src.includes(repo)) return `${repo} assente dalla catena`;
  }
  const icore = src.indexOf("primebrick-v3-core-py");
  const idal = src.indexOf("primebrick-v3-dal-py");
  const isdk = src.indexOf("primebrick-v3-sdk-py");
  if (!(icore < idal && idal < isdk)) return "ordine di dipendenza errato (atteso core-py → dal-py → sdk-py)";
  return true;
});

// ── 5 METADATA — production-grade PyPI page ──────────────────────────────
check("METADATA pyproject production-grade: classifiers, license, urls in tutti e tre", () => {
  const bad = [];
  for (const r of REPOS) {
    const t = readFileSync(join(LANEPY, r, "pyproject.toml"), "utf8");
    if (!/classifiers\s*=/.test(t)) bad.push(`${r}: classifiers assenti`);
    if (!/license/.test(t)) bad.push(`${r}: license assente`);
    if (!/\[project\.urls\]/.test(t)) bad.push(`${r}: urls assenti`);
  }
  return bad.length === 0 ? true : bad.slice(0, 3).join(" | ");
});

// ── 6 INTER-DEPS — pip must resolve the whole chain from one install ─────
// Measured 2026-12-28 in the post-publish docker probe: pip install
// primebrick-sdk did NOT pull primebrick-dal/core — the pyprojects carried
// only external pins, and the import died ModuleNotFoundError. An external
// author's single pip install must resolve the full chain transitively.
check("INTER-DEPS la catena inter-package e' dichiarata: dal->core, sdk->dal+core", () => {
  const read = (r) => readFileSync(join(LANEPY, r, "pyproject.toml"), "utf8");
  const bad = [];
  if (!/["']primebrick-core==/.test(read("primebrick-v3-dal-py"))) bad.push("dal-py: primebrick-core pin assente");
  const sdk = read("primebrick-v3-sdk-py");
  if (!/["']primebrick-dal==/.test(sdk)) bad.push("sdk-py: primebrick-dal pin assente");
  if (!/["']primebrick-core==/.test(sdk)) bad.push("sdk-py: primebrick-core pin assente");
  return bad.length === 0 ? true : bad.join(" | ");
});

console.log(`\npy-release-loop — PASS ${pass} FAIL ${fail}`);
if (failures.length) console.log(`fallimenti: ${failures.join(" | ")}`);
process.exit(fail ? 1 : 0);
