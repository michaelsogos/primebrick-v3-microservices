#!/usr/bin/env node
/**
 * py-pin-triangle.spec.mjs — the production pin coherence contract.
 *
 * The end-user truth: a python brick born in production carries the SAME
 * library train an external author gets from PyPI. The triangle:
 *
 *   latest primebrick-sdk on PyPI          (the published train)
 *     == FROM pin in py-boilerplate/Dockerfile   (what bricks are born with)
 *     == pip pins in python-brick-runtime.Dockerfile  (what the base carries)
 *     == pip list inside the built base image       (physical proof)
 *
 * Plus the certification surfaces must import inside the production base
 * image — the open-source seam promise enforced at construction.
 *
 * Self-maintaining alarm: after any future train release the spec goes RED
 * until the pin wave advances — exactly the coherence duty the deployment
 * model ratifies (W-PILOT.1 / train-integration debt).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const USV3 = resolve(HERE, "..");
const CONSTELLATION = dirname(USV3);
const WORKSPACE_SCRIPTS = join(CONSTELLATION, "primebrick-workspace", "scripts");

let passed = 0, failed = 0;
const failures = [];
async function check(name, fn) {
  try { await fn(); passed++; console.log(`  ok ${passed + failed}. ${name}`); }
  catch (e) { failed++; failures.push(`${name}: ${e.message.split("\n")[0]}`); console.log(`  FAIL ${name} — ${e.message.split("\n")[0]}`); }
}

function docker(args, allowFail = false) {
  const r = spawnSync("docker", args, { encoding: "utf8", timeout: 120000, windowsHide: true });
  if (r.status !== 0 && !allowFail) throw new Error(`docker rc=${r.status}: ${(r.stderr ?? "").slice(0, 200)}`);
  return (r.stdout ?? "").trim();
}

// ── gather the three corners ──────────────────────────────────────────────
const brickDockerfile = readFileSync(join(USV3, "py-boilerplate", "Dockerfile"), "utf8");
const brickPin = (brickDockerfile.match(/^FROM primebrick\/python-brick-runtime:([\d.]+)/m) ?? [])[1];

const baseDockerfilePath = join(WORKSPACE_SCRIPTS, "python-brick-runtime.Dockerfile");
const baseDockerfile = readFileSync(baseDockerfilePath, "utf8");
const basePipPins = {};
for (const m of baseDockerfile.matchAll(/"(primebrick-(?:core|dal|sdk))==([\d.]+)"/g)) basePipPins[m[1]] = m[2];

const trainVersion = (spawnSync("docker", ["run", "--rm", "python:3.13-slim", "python", "-c",
  "import json,urllib.request;print(json.load(urllib.request.urlopen('https://pypi.org/pypi/primebrick-sdk/json'))['info']['version'])"],
  { encoding: "utf8", timeout: 120000, windowsHide: true }).stdout ?? "").trim() || null;

console.log(`triangolo: PyPI train=${trainVersion}  brick FROM=${brickPin}  base pins=${JSON.stringify(basePipPins)}`);
const baseTag = brickPin ? `primebrick/python-brick-runtime:${brickPin}` : null;

// ── the contract ──────────────────────────────────────────────────────────
await check("il brick dichiara FROM python-brick-runtime:<versione>", () => {
  assert.ok(brickPin, "FROM pin assente nel Dockerfile del boilerplate");
});
await check("la base image dichiara i pin pip delle tre lib", () => {
  assert.deepEqual(Object.keys(basePipPins).sort(), ["primebrick-core", "primebrick-dal", "primebrick-sdk"]);
});
await check("PyPI pubblico risponde con la versione del treno", () => {
  assert.ok(trainVersion && /^\d+\.\d+\.\d+$/.test(trainVersion), `train irrisolvibile: ${trainVersion}`);
});
await check("brick FROM == treno PyPI pubblicato", () => {
  assert.equal(brickPin, trainVersion, `brick nato a ${brickPin}, il consumatore pip riceve ${trainVersion}`);
});
await check("pin pip base image == treno PyPI pubblicato (tutte e tre)", () => {
  for (const [pkg, v] of Object.entries(basePipPins)) assert.equal(v, trainVersion, `${pkg} pinnato ${v}`);
});
await check("l'immagine base del pin esiste sulla macchina", () => {
  const r = spawnSync("docker", ["image", "inspect", baseTag], { windowsHide: true });
  assert.equal(r.status, 0, `${baseTag} mancante — la pipeline la costruirebbe, ma la misura esige il byte reale`);
});
await check("pip list dentro l'immagine == pin dichiarati", () => {
  const out = docker(["run", "--rm", baseTag, "pip", "list", "--format", "json"]);
  const versions = Object.fromEntries(JSON.parse(out).map((p) => [p.name, p.version]));
  for (const pkg of ["primebrick-core", "primebrick-dal", "primebrick-sdk"]) {
    assert.equal(versions[pkg], trainVersion, `${pkg} dentro l'immagine: ${versions[pkg]}`);
  }
});
await check("superfici certificazione importabili nell'immagine produzione", () => {
  const probeSrc = [
    "from primebrick_core.canonical_json import canonical_json",
    "from primebrick_sdk.brick_enrollment import runtime_keypair_from_seed",
    "import primebrick_sdk.runtime_identity",
    "kp = runtime_keypair_from_seed(bytes(32))",
    "assert canonical_json({'b':1,'a':2}) == '{\"a\":2,\"b\":1}'",
    "print('certification surfaces OK')",
  ].join("\n");
  const b64 = Buffer.from(probeSrc, "utf8").toString("base64");
  const r = spawnSync("docker", ["run", "--rm", baseTag, "python", "-c",
    `import base64;exec(base64.b64decode('${b64}'))`], { encoding: "utf8", timeout: 60000, windowsHide: true });
  assert.equal(r.status, 0, `import fallito: ${(r.stderr ?? "").slice(-200)}`);
  assert.ok((r.stdout ?? "").includes("certification surfaces OK"));
});

console.log(`\n${passed} verdi, ${failed} rosse`);
if (failed) { console.log("ROSSE:", failures.join(" | ")); process.exit(1); }
