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
 *   2. NOTHING else — cucitura pip (W-PILOT.1, 2026-12-29): the product
 *      libraries are NOT vendored anymore. The brick Dockerfile is
 *      FROM primebrick/python-brick-runtime — the base image carries the
 *      pip-installed published libraries, exactly what an external author
 *      consumes. The constellation lib checkouts are irrelevant to the
 *      production artifact: they stay the dev-loop source, bind-mounted
 *      live in lane containers, never part of the shipped byte.
 *   3. The context is the docker build context, self-contained: no symlink,
 *      no reference outside itself, no mount at runtime.
 *
 * Syntax enforcement lives in the image build (compileall gate in the
 * Dockerfile) — enforcement at construction, never a boot-time surprise.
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

if (!existsSync(join(brickDir, "Dockerfile"))) {
  console.error(`${service}: ${brickDir} non e' un brick python (Dockerfile assente)`);
  process.exit(1);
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

console.log(`${service}: contesto auto-contenuto in ${outDir}`);
console.log("  brick: src, db-meta, fe, dev_watch.py, Dockerfile — libs da pip via base image (zero vendoring)");
console.log(`  build: docker build --target runtime -t <tag> ${outDir}`);
