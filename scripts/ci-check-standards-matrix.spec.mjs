#!/usr/bin/env bun
/**
 * ci-check-standards-matrix.spec.mjs — wave fix-ci-check-standards-matrix.
 *
 * Mode 1 (pre-merge, default):  bun spec.mjs <workflow.yml> <services-root>
 *   V1 YAML parses · V2 no hardcoded fossil service list · V3 dynamic
 *   discovery wired (discover job + fromJSON) · V4 discovery predicate run in
 *   <services-root> selects exactly the measured service set · V5 dead repo
 *   name primebrick-dal-v3 absent, real primebrick-v3-dal present · V6/V7 all
 *   referenced repos/branches exist on GitHub (token via GH_TOKEN env,
 *   graceful skip without it) · V8 no gating machinery introduced.
 *
 * Mode 2 (prova del 9, post-merge): bun spec.mjs --verify-run <run-id>
 *   V9 the real GitHub Actions run: matrix legs == the service set, no dead
 *   legs, outcomes match the local measurement (clean green / dirty red),
 *   check-types no longer dies on a missing-repo checkout.
 *
 * Exit 0 = all green, 1 = failures. No pipes on evidence.
 */
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";

const EXPECTED = [
  "avalon", "avscan", "bedivere", "blaise", "boilerplate", "chancellor",
  "crm", "galahad", "herald", "kay", "lancelot", "nimue", "waker",
].sort();
const DIRTY = { bedivere: 10, lancelot: 2, waker: 1 }; // measured 2026-12-29 @develop tip

let pass = 0, fail = 0, skip = 0;
const ok = (id, msg) => { pass++; console.log(`  PASS ${id} — ${msg}`); };
const ko = (id, msg) => { fail++; console.log(`  FAIL ${id} — ${msg}`); };
const sk = (id, msg) => { skip++; console.log(`  SKIP ${id} — ${msg}`); };

async function ghApi(path, token) {
  const res = await fetch(`https://api.github.com${path}`, {
    headers: { Authorization: `token ${token}`, "User-Agent": "primebrick-spec" },
  });
  return { status: res.status, json: async () => res.json() };
}

if (process.argv[2] === "--verify-run") {
  const runId = process.argv[3];
  const token = process.env.GH_TOKEN;
  if (!token) { console.error("GH_TOKEN env required — cannot verify run"); process.exit(2); }
  const jobs = await ghApi(`/repos/michaelsogos/primebrick-v3-microservices/actions/runs/${runId}/jobs?per_page=40`, token);
  if (jobs.status !== 200) { console.error(`jobs API ${jobs.status}`); process.exit(1); }
  const data = await jobs.json();
  const legs = data.jobs.filter((j) => j.name.startsWith("check-standards ("));
  const legServices = legs.map((j) => j.name.match(/\((.+)\)/)[1]).sort();
  if (JSON.stringify(legServices) === JSON.stringify(EXPECTED))
    ok("V9a", `matrix legs == expected 13 services (${legServices.length})`);
  else ko("V9a", `matrix legs mismatch: got [${legServices.join(" ")}]`);
  const dead = legServices.filter((s) => !EXPECTED.includes(s));
  if (dead.length === 0) ok("V9b", "no dead-service legs");
  else ko("V9b", `dead legs present: ${dead.join(", ")}`);
  const mismatch = [];
  for (const j of legs) {
    const svc = j.name.match(/\((.+)\)/)[1];
    const shouldBeGreen = !(svc in DIRTY);
    const green = j.conclusion === "success";
    if (green !== shouldBeGreen) mismatch.push(`${svc}:${j.conclusion}`);
  }
  if (mismatch.length === 0) ok("V9c", "every leg outcome matches the local measurement (honest red where debt exists)");
  else ko("V9c", `outcome mismatches: ${mismatch.join(", ")}`);
  const ct = data.jobs.find((j) => j.name === "check-types");
  if (!ct) ko("V9d", "check-types job missing");
  else {
    const log = await fetch(`https://api.github.com/repos/michaelsogos/primebrick-v3-microservices/actions/jobs/${ct.id}/logs`, {
      headers: { Authorization: `token ${token}`, "User-Agent": "primebrick-spec" }, redirect: "follow",
    }).then((r) => r.text());
    if (!/Repository not found/.test(log))
      ok("V9d", "check-types no longer dies on a missing-repo checkout");
    else ko("V9d", "check-types still dies at a repository checkout");
  }
  console.log(`\nspec: ${pass} pass, ${fail} fail, ${skip} skip`);
  process.exit(fail ? 1 : 0);
}

// ── mode 1: static pre-merge verification ────────────────────────────────────
const [wfPath, servicesRoot] = [process.argv[2], process.argv[3]];
if (!wfPath || !servicesRoot || !existsSync(wfPath)) {
  console.error("usage: bun ci-check-standards-matrix.spec.mjs <workflow.yml> <services-root> | --verify-run <id>");
  process.exit(2);
}
const wf = readFileSync(wfPath, "utf8");

// V1 — YAML parses (python yaml, zero-dep shell-out)
try {
  execFileSync("python", ["-c", "import yaml,sys; yaml.safe_load(open(sys.argv[1],encoding='utf-8').read())", wfPath], { stdio: "pipe" });
  ok("V1", "workflow YAML parses");
} catch (e) { ko("V1", `YAML parse error: ${String(e.stderr ?? e).slice(0, 160)}`); }

// V2 — no hardcoded fossil service list in the matrix
const FOSSIL_RE = /service:\s*\[[^\]]*\b(ai|emailsender|lancelot|herald|avalon|waker|nimue|galahad|blaise|avscan|bedivere)\b/;
if (!FOSSIL_RE.test(wf)) ok("V2", "no hardcoded service names in matrix");
else ko("V2", "hardcoded fossil names detected in the matrix list");

// V3 — dynamic discovery wired
const hasDiscoverJob = /^ {2}discover:/m.test(wf);
const consumesFromJson = /fromJSON\(needs\.discover\.outputs\.services\)/.test(wf);
const emitsOutput = /GITHUB_OUTPUT/.test(wf) && /services=/.test(wf);
if (hasDiscoverJob && consumesFromJson && emitsOutput) ok("V3", "discover job wired: output services consumed via fromJSON");
else ko("V3", `discovery wiring broken (job:${hasDiscoverJob} fromJSON:${consumesFromJson} output:${emitsOutput})`);

// V4 — the discovery predicate selects exactly the measured service set
const discovered = readdirSync(servicesRoot, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(`${servicesRoot}/${d.name}/src/index.ts`))
  .map((d) => d.name)
  .sort();
if (JSON.stringify(discovered) === JSON.stringify(EXPECTED))
  ok("V4", `discovery predicate == expected set (${discovered.length} services)`);
else ko("V4", `discovery mismatch: got [${discovered.join(" ")}]`);

// V5 — dead repo name absent, real one present
const deadName = /primebrick-dal-v3/.test(wf);
const realName = /primebrick-v3-dal/.test(wf);
if (!deadName && realName)
  ok("V5", "dal checkout references the real repo primebrick-v3-dal, dead name gone");
else ko("V5", `dead/real dal name state wrong (dead:${deadName} real:${realName})`);

// V6/V7 — referenced repos+branches exist (graceful without token)
const token = process.env.GH_TOKEN;
if (!token) { sk("V6", "no GH_TOKEN env"); sk("V7", "no GH_TOKEN env"); }
else {
  const refs = [...wf.matchAll(/repository:\s*(michaelsogos\/[\w.-]+)[\s\S]{0,120}?ref:\s*([\w.-]+)/g)].map((m) => ({ repo: m[1], ref: m[2] }));
  const badRepo = [], badRef = [];
  for (const { repo, ref } of refs) {
    const r = await ghApi(`/repos/${repo}`, token);
    if (r.status !== 200) { badRepo.push(repo); continue; }
    const b = await ghApi(`/repos/${repo}/branches/${ref}`, token);
    if (b.status !== 200) badRef.push(`${repo}@${ref}`);
  }
  if (badRepo.length === 0) ok("V6", `all ${refs.length} referenced repos exist`);
  else ko("V6", `missing repos: ${badRepo.join(", ")}`);
  if (badRef.length === 0) ok("V7", "all referenced branches exist");
  else ko("V7", `missing branches: ${badRef.join(", ")}`);
}

// V8 — no gating machinery introduced
if (!/ruleset|required_status|branch-protection/i.test(wf)) ok("V8", "no gating/protection machinery in workflow");
else ko("V8", "gating machinery detected - CI must inform, never block");

// V10 — the check-types net measures the develop constellation (ratified
// 2026-12-29, user choice A): every lib checkout inside the check-types job
// references develop, never main — mixing released libs with sdk-develop
// produced false red on release-train state, not code drift.
const ctSection = wf.slice(wf.indexOf("  check-types:"));
const mainRefs = (ctSection.match(/ref:\s*main/g) ?? []).length;
if (ctSection.length > 0 && mainRefs === 0) ok("V10", "check-types lib refs all develop (constellation semantics)");
else ko("V10", `check-types carries ${mainRefs} ref:main — released-libs mix, not the constellation`);

console.log(`\nspec: ${pass} pass, ${fail} fail, ${skip} skip`);
process.exit(fail ? 1 : 0);
