#!/usr/bin/env node
/**
 * py-surface-alerts.spec.mjs — conformance-drift alarm machinery (W-ALARM.3).
 *
 * End-user result codified (the end-user is the lane agent + the releasing
 * human): when a golden corpus evolves in fabric-spec, an alert entry appears
 * in registry/surface-alerts.json carrying the exact surface/files/cases;
 * every lane session SEES the open alerts injected in-context; the TS release
 * chain DEAD-STOPS while any alert is awaiting-alignment unless the human
 * passes --force-drift-acknowledged (an act ledgered in the registry itself);
 * entries clear only when the fresh matrix measures green (or not-owed) for
 * py/cs/rs. The designed-red truth lives in ONE multi-language expectations
 * file — never per-language fragments.
 *
 * RED before implementation: the registry, the pure core, the guard module,
 * the inject block and the unified expectations do not exist yet.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const FABRIC = "D:/git/primebrick/_lanes/py/primebrick-v3-fabric-spec";
const SDK = "D:/git/primebrick/primebrick-v3-sdk";
const INJECT = "D:/git/primebrick/_platform/workspace-develop/devin-workspace/hooks/protocol-inject.mjs";

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) { pass++; console.log(`PASS ${name}`); }
  else { fail++; failures.push(name); console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`); }
}
function sh(cmd, args, cwd, env = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", timeout: 180_000, env: { ...process.env, ...env } });
  return { code: r.status ?? 1, out: `${r.stdout ?? ""}\n${r.stderr ?? ""}` };
}
function scratch() {
  const d = join(tmpdir(), `sa-spec-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(d, { recursive: true });
  return d;
}

// ═══ 1. REGISTRY-FORMAT — the machine-maintained alert registry exists ═══
{
  const p = join(FABRIC, "registry", "surface-alerts.json");
  let ok = false, detail = "";
  try {
    const d = JSON.parse(readFileSync(p, "utf8"));
    ok = d.version === 1 && Array.isArray(d.alerts) && Array.isArray(d.overrides) && typeof d.semantics === "string";
  } catch (e) { detail = String(e).slice(0, 120); }
  check("REGISTRY-FORMAT: surface-alerts.json exists, v1 shape (alerts+overrides+semantics)", ok, detail);
}

// ═══ 2-4. PURE CORE behavioral — drift application + clearing semantics ═══
// The core is exercised through a small bun driver importing the real module
// — never re-implemented here. Fixture inputs, verdicts asserted exactly.
const DRIVER = `
import { applyDrift, applyMeasurements } from "${"D:/git/primebrick/_lanes/py/primebrick-v3-fabric-spec".replaceAll("/", "/")}/tools/lib/surface-alerts.ts";
const mode = process.argv[2];
if (mode === "drift") {
  const base = { version: 1, semantics: "x", alerts: [], overrides: [] };
  const one = applyDrift({
    alerts: base,
    driftedFiles: ["golden/entity-meta-merge/vectors.json"],
    surfaceOf: (f) => f.includes("entity-meta-merge") ? "entity-meta-merge" : null,
    casesDiff: { "entity-meta-merge": { added: ["merge/seq-bound-derived", "merge/seq-format-authored-throws"], removed: [] } },
    now: "2026-12-28T20:00:00.000Z",
  });
  const dup = applyDrift({
    alerts: one, driftedFiles: ["golden/entity-meta-merge/vectors.json"],
    surfaceOf: (f) => "entity-meta-merge",
    casesDiff: { "entity-meta-merge": { added: [], removed: [] } },
    now: "2026-12-28T21:00:00.000Z",
  });
  console.log(JSON.stringify({ one, dup }));
} else {
  const base = { version: 1, semantics: "x", overrides: [], alerts: [
    { surface: "s-full", first_detected_at: "t", last_detected_at: "t", golden_files: [], cases_added: [], cases_removed: [], status: "awaiting-alignment", aligned_at: null },
    { surface: "s-partial", first_detected_at: "t", last_detected_at: "t", golden_files: [], cases_added: [], cases_removed: [], status: "awaiting-alignment", aligned_at: null },
    { surface: "s-designedred", first_detected_at: "t", last_detected_at: "t", golden_files: [], cases_added: [], cases_removed: [], status: "awaiting-alignment", aligned_at: null },
    { surface: "s-notowed", first_detected_at: "t", last_detected_at: "t", golden_files: [], cases_added: [], cases_removed: [], status: "awaiting-alignment", aligned_at: null },
  ] };
  const out = applyMeasurements({
    alerts: base,
    green: { "s-full": ["py","cs","rs"], "s-partial": ["py"], "s-designedred": ["py","cs","rs"], "s-notowed": ["py","cs"] },
    languages: ["py","cs","rs"],
    expectations: { languages: {
      py: { surfaces: { "s-designedred": { verdict: "designed-red" } } },
      cs: { surfaces: {} },
      rs: { surfaces: { "s-notowed": { verdict: "not-owed" } } },
    } },
    now: "2026-12-28T22:00:00.000Z",
  });
  console.log(JSON.stringify(out));
}
`;
{
  const dir = scratch();
  const driverPath = join(dir, "driver.ts");
  writeFileSync(driverPath, DRIVER);
  const drift = sh("bun", [driverPath, "drift"], FABRIC);
  let d = null;
  try { d = JSON.parse(drift.out.trim().split("\n").pop()); } catch {}
  const entry = d?.one?.alerts?.[0];
  check("DRIFT-WRITE-CORE: drift on entity-meta-merge creates awaiting entry with exact surface+files+added cases",
    entry?.surface === "entity-meta-merge" &&
    entry?.status === "awaiting-alignment" &&
    entry?.golden_files?.includes("golden/entity-meta-merge/vectors.json") &&
    entry?.cases_added?.length === 2 &&
    entry?.cases_added?.includes("merge/seq-bound-derived"),
    drift.out.slice(0, 200));
  check("DRIFT-IDEMPOTENT: re-drift same surface keeps ONE entry, refreshes last_detected_at",
    d?.dup?.alerts?.length === 1 &&
    d?.dup?.alerts?.[0]?.last_detected_at === "2026-12-28T21:00:00.000Z" &&
    d?.dup?.alerts?.[0]?.first_detected_at === "2026-12-28T20:00:00.000Z");

  const meas = sh("bun", [driverPath, "measure"], FABRIC);
  let m = null;
  try { m = JSON.parse(meas.out.trim().split("\n").pop()); } catch {}
  const by = (s) => m?.alerts?.find((a) => a.surface === s);
  check("CLEARING-CORE: green across py+cs+rs aligns with aligned_at; partial green stays awaiting",
    by("s-full")?.status === "aligned" && by("s-full")?.aligned_at === "2026-12-28T22:00:00.000Z" &&
    by("s-partial")?.status === "awaiting-alignment",
    meas.out.slice(0, 200));
  check("CLEARING-SEMANTICS: designed-red does NOT clear (ratifica covers old cases); not-owed + green others DOES clear",
    by("s-designedred")?.status === "awaiting-alignment" &&
    by("s-notowed")?.status === "aligned");
  rmSync(dir, { recursive: true, force: true });
}

// ═══ 5-7. GUARD behavioral — real release-chain runs against fixture alerts ═══
// The alerts path is overridable via SURFACE_ALERTS_PATH (testability seam);
// --dry-run never writes release state. The dead-stop must name the surface.
{
  const dir = scratch();
  const fx = join(dir, "surface-alerts.json");
  const openFx = { version: 1, semantics: "x", overrides: [], alerts: [
    { surface: "entity-meta-merge", first_detected_at: "t", last_detected_at: "t", golden_files: [], cases_added: [], cases_removed: [], status: "awaiting-alignment", aligned_at: null },
  ] };
  writeFileSync(fx, JSON.stringify(openFx));

  const blocked = sh("bun", ["tools/release-chain.ts", "--dry-run", "--yes"], SDK, { SURFACE_ALERTS_PATH: fx });
  check("GUARD-BLOCKS: chain dead-stops with open alert, report names the surface",
    blocked.out.includes("entity-meta-merge") && /drift|align/i.test(blocked.out),
    blocked.out.slice(-300));

  const forced = sh("bun", ["tools/release-chain.ts", "--dry-run", "--yes", "--force-drift-acknowledged"], SDK, { SURFACE_ALERTS_PATH: fx });
  const stopLine = /DRIFT GUARD dead-stop/i.test(forced.out);
  let overrideWritten = false;
  try { overrideWritten = JSON.parse(readFileSync(fx, "utf8")).overrides.length === 1; } catch {}
  check("GUARD-OVERRIDE: --force-drift-acknowledged bypasses the dead-stop AND ledgers the override in the registry",
    !stopLine && overrideWritten,
    `stopline=${stopLine} override=${overrideWritten} — ${forced.out.slice(-200)}`);

  const scopeDriver = join(dir, "scope.ts");
  writeFileSync(scopeDriver, `
import { evaluateDriftGuard } from "D:/git/primebrick/primebrick-v3-sdk/tools/lib/drift-guard.ts";
const alerts = { version: 1, overrides: [], alerts: [{ surface: "s", status: "awaiting-alignment", first_detected_at: "t", cases_added: [] }] };
const pyOnly = evaluateDriftGuard({ alerts, repoNames: ["core-py", "dal-py", "sdk-py"] });
const tsLib = evaluateDriftGuard({ alerts, repoNames: ["core", "sdk"] });
console.log(JSON.stringify({ pyOnly, tsLib }));
`);
  const scopeRun = sh("bun", [scopeDriver], SDK);
  let sc = null;
  try { sc = JSON.parse(scopeRun.out.trim().split("\n").pop()); } catch {}
  check("GUARD-SCOPE: python-only release set never engages the guard; a TS reference lib always does",
    sc?.pyOnly?.engaged === false && sc?.tsLib?.engaged === true && sc?.tsLib?.openSurfaces?.includes("s"),
    scopeRun.out.slice(0, 200));
  rmSync(dir, { recursive: true, force: true });
}

// ═══ 8. INJECT-VISIBILITY — open alerts are injected in every session ═══
{
  const dir = scratch();
  const fabDir = join(dir, "primebrick-v3-fabric-spec", "registry");
  mkdirSync(fabDir, { recursive: true });
  writeFileSync(join(fabDir, "surface-alerts.json"), JSON.stringify({ version: 1, semantics: "x", overrides: [], alerts: [
    { surface: "entity-meta-merge", first_detected_at: "2026-12-28", last_detected_at: "t", golden_files: [], cases_added: ["merge/x"], cases_removed: [], status: "awaiting-alignment", aligned_at: null },
  ] }));
  mkdirSync(join(dir, "temp", "hookstate"), { recursive: true });
  const payload = JSON.stringify({ session_id: "sa-spec", hook_event_name: "UserPromptSubmit" });
  const r = spawnSync("node", [INJECT], { encoding: "utf8", input: payload, timeout: 15000, env: { ...process.env, DEVIN_PROJECT_DIR: dir } });
  const out = `${r.stdout ?? ""}`;
  // the marker is the block header itself — DECISIONS.md already carries the
  // words surface/entity-meta-merge, so a bare substring match passes vacuously
  // (measured in the RED run: 2 false passes). Only the dedicated block header
  // is evidence of the wiring.
  check("INJECT-VISIBILITY: open alert surfaced in-context with the dedicated block header + surface name",
    out.includes("ALLARMI SUPERFICI CONTRATTUALI") && out.includes("entity-meta-merge"),
    out.slice(-250));
  const clean = spawnSync("node", [INJECT], { encoding: "utf8", input: payload, timeout: 15000, env: { ...process.env, DEVIN_PROJECT_DIR: join(dir, "nonexistent-root") } });
  check("INJECT-DEGRADES: missing registry never breaks the injection",
    (clean.status ?? 1) === 0);
  rmSync(dir, { recursive: true, force: true });
}

// ═══ 9-10. EXPECTATIONS unification — one multi-language file, oracle readers migrated ═══
{
  const uni = join(FABRIC, "registry", "expectations.json");
  const old = join(FABRIC, "registry", "python-expectations.json");
  let shape = false, pyCount = 0, detail = "";
  try {
    const d = JSON.parse(readFileSync(uni, "utf8"));
    shape = typeof d.languages === "object" && d.languages.py?.surfaces && d.languages.rs?.surfaces !== undefined && d.languages.cs?.surfaces !== undefined;
    pyCount = Object.keys(d.languages.py.surfaces).length;
  } catch (e) { detail = String(e).slice(0, 100); }
  check("EXPECTATIONS-UNIFIED: expectations.json multi-language (py+rs+cs), py surface census preserved (>=40)",
    shape && pyCount >= 40, `shape=${shape} pyCount=${pyCount} ${detail}`);
  check("EXPECTATIONS-OLD-GONE: python-expectations.json retired — single truth, never fragments",
    !existsSync(old));
  const specs = ["specs/compliance-matrix.spec.ts", "specs/m3-exit-gate.spec.ts", "specs/w6-meta-derivation-visibility.spec.ts"];
  let readers = true, stale = false;
  for (const s of specs) {
    const p = join(FABRIC, s);
    if (!existsSync(p)) { readers = false; continue; }
    const t = readFileSync(p, "utf8");
    if (!t.includes("registry/expectations.json")) readers = false;
    if (t.includes("python-expectations")) stale = true;
  }
  check("ORACLE-READERS: the three tribunal specs read registry/expectations.json, zero python-expectations references",
    readers && !stale);
}

console.log(`\n=== py-surface-alerts: PASS ${pass} FAIL ${fail}`);
if (failures.length) console.log(`failed: ${failures.join(", ")}`);
process.exit(fail > 0 ? 1 : 0);
