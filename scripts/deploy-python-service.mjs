#!/usr/bin/env node
/**
 * deploy-python-service.mjs — produce a self-contained deployable dir for
 * one python microservice. The python mirror of deploy-service.mjs (the
 * `pnpm deploy` artifact path) — same contract, simpler mechanism:
 *
 *   node scripts/deploy-python-service.mjs <service-dir-name>   # e.g. py-boilerplate
 *
 * What it does:
 *   1. Copies the brick payload (src/, db-meta/, fe/, dev_watch.py,
 *      Dockerfile) into <constellation>/temp/deploy-out/<service>/.
 *   2. Vendors the product library source trees physically inside the
 *      context — libs/sdk/src ← primebrick-v3-sdk-py/src, libs/dal/src ←
 *      primebrick-v3-dal-py/src, libs/core/src ← primebrick-v3-core-py/src —
 *      the exact layout libs/README.md documents and the Dockerfile's
 *      PYTHONPATH consumes. The vendored tree IS the artifact: byte-identical
 *      to the constellation state at build time, like the TS vendored
 *      workspace packages.
 *   3. The context is the docker build context, self-contained: no symlink,
 *      no reference outside itself, no mount at runtime.
 *
 * Why it is simpler than the TS path and that is honest, not lazy:
 * python product libraries are pure source trees — no install step, no
 * node_modules, no symlinks (measured zero in the trees), no compilation
 * against the database. Vendoring is therefore recursive copy and nothing
 * else. Syntax enforcement lives in the image build (compileall gate in
 * the Dockerfile) — enforcement at construction, never a boot-time surprise.
 *
 * Constellation-relative by construction: the libraries resolve as siblings
 * of this repo's checkout — the machine constellation when UAT builds from
 * machine checkouts, the lane constellation when a lane verifies its work.
 * Same relativity as the brick's runtime bootstrap: one geometry, two worlds.
 */

import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const service = process.argv[2];
if (!service) {
  console.error("usage: node scripts/deploy-python-service.mjs <service-dir-name>");
  process.exit(1);
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const constellation = dirname(repoRoot);
const brickDir = join(repoRoot, service);
const outDir = join(constellation, "temp", "deploy-out", service);

// Fail-closed inputs — a missing library checkout is a loud build failure,
// never a half-vendored context that boots nothing.
const LIBS = [
  ["primebrick-v3-sdk-py", "sdk", "src/primebrick_sdk/create_microservice.py"],
  ["primebrick-v3-dal-py", "dal", "src/primebrick_dal/executor.py"],
  ["primebrick-v3-core-py", "core", "src/primebrick_core/ext_json.py"],
];
if (!existsSync(join(brickDir, "Dockerfile"))) {
  console.error(`${service}: ${brickDir} non e' un brick python (Dockerfile assente)`);
  process.exit(1);
}
for (const [repo, , probe] of LIBS) {
  if (!existsSync(join(constellation, repo, probe))) {
    console.error(`${service}: libreria ${repo} assente o incompleta nella costellazione ${constellation} (probe ${probe}) — il vendoring non puo' mentire`);
    process.exit(1);
  }
}

// Copie pure — esclusi i derivati: __pycache__ e fe/dist sono output
// rigenerati (il bytecode in build, fe/dist al boot), mai artefatti d'ingresso.
function copyFilter(src) {
  const norm = src.replace(/\\/g, "/");
  if (norm.includes("__pycache__")) return false;
  if (/\/fe\/dist(\/|$)/.test(norm)) return false;
  return true;
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

for (const entry of ["src", "db-meta", "fe"]) {
  cpSync(join(brickDir, entry), join(outDir, entry), { recursive: true, filter: copyFilter });
}
for (const file of ["dev_watch.py", "Dockerfile"]) {
  cpSync(join(brickDir, file), join(outDir, file));
}
// Il seme libs/ del clone-source (solo README/.gitkeep) non serve: il
// vendoring scrive la struttura vera ex novo.
for (const [repo, short] of LIBS) {
  cpSync(join(constellation, repo, "src"), join(outDir, "libs", short, "src"), { recursive: true, filter: copyFilter });
}

console.log(`${service}: contesto auto-contenuto in ${outDir}`);
console.log("  brick: src, db-meta, fe, dev_watch.py, Dockerfile");
console.log("  vendored: libs/sdk/src ← primebrick-v3-sdk-py, libs/dal/src ← primebrick-v3-dal-py, libs/core/src ← primebrick-v3-core-py");
console.log(`  build: docker build --target runtime -t <tag> ${outDir}`);
