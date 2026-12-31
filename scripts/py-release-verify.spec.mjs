#!/usr/bin/env node
/**
 * py-release-verify.spec.mjs — end-user verification of a published python
 * release. The end user here is the PIP CONSUMER: a clean container that
 * pip-installs the three libs from the PUBLIC PyPI and exercises the
 * contracted behaviors the release must carry.
 *
 * RED before the release exists on PyPI (pip install fails — non-vacuous
 * by construction), GREEN only when the published artifact carries every
 * fix. Never a mechanism check: the probe measures what the consumer gets.
 *
 * Usage: node scripts/py-release-verify.spec.mjs
 */
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PROBE = join(HERE, "py-release-verify-probe.py").replaceAll("\\", "/");
// docker daemon interprets mount sources in the HOST filesystem view —
// the probe path is already host-shaped (D:/...) on this machine.

const install =
  "pip install --quiet primebrick-core==3.0.3 primebrick-dal==3.0.3 primebrick-sdk==3.0.3 && " +
  "python /probe/py-release-verify-probe.py";

console.log("py-release-verify: clean-container pip install from public PyPI + behavior probe");
const r = spawnSync(
  "docker",
  [
    "run", "--rm",
    "-v", `${PROBE}:/probe/py-release-verify-probe.py:ro`,
    "python:3.13-slim",
    "sh", "-c", install,
  ],
  { encoding: "utf8", timeout: 600000 },
);

const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
console.log(out.trim());
if (r.error) {
  console.error(`FAIL probe execution: ${r.error.message}`);
  process.exit(1);
}
if (r.status !== 0) {
  console.error(`\nRED — the published artifact does not carry the contracted fixes (or does not exist yet)`);
  process.exit(1);
}
console.log("\nGREEN — py release 3.0.3 verified end-user on the public PyPI artifact");
