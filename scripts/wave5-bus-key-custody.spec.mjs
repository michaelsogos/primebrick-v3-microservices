#!/usr/bin/env node
/**
 * wave-5 spec — chiave bus fuori dal database (custody unification piece-11 FLE).
 *
 * End-user contract measured on the live lane stack:
 *   1. graduation invariant — gate off: the writer behaves byte-identically to today;
 *   2. gate on: new rotations write self-describing wrapped blobs, never plaintext;
 *   3. backup immunity — the raw stored field alone cannot yield the bus key;
 *   4. migration runner — pre-wave raw rows are rewrapped in place, material intact;
 *   5. readers without mesh root fail typed, never silent;
 *   6. derivation continuity — envelope roundtrip byte-exact with the same material;
 *   7. live regression — the certified python brick is still communicating on the bus;
 *   8. zero residue.
 *
 * The driver runs inside the lane lancelot container against the REAL substrate
 * (PG system schema, Redis mesh rendezvous) on a dedicated test ref that no
 * consumer reads — the shared fleet is never touched.
 */
import { execFileSync } from "node:child_process";

const CONTAINER = process.env.WAVE5_CONTAINER ?? "lancelot-py";
const results = [];
function record(scene, ok, detail) {
  results.push({ scene, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${scene} — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
}

const IN_CTR = "/mnt/host/d/git/primebrick/_lanes/py/primebrick-us-v3/scripts";

function dockerExec(script, timeoutMs = 240000) {
  // timeout INSIDE the container — an exec killed host-side leaves zombie
  // processes holding resources (wave-4 harness lesson, ledger §11.6).
  return execFileSync(
    "docker",
    ["exec", CONTAINER, "sh", "-c", `timeout 400 bun ${script}`],
    { encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 },
  );
}

console.log("== wave-5 bus-key custody — RED/GREEN measurement ==\n");

// ── driver scenes (in-container, real substrate)
let driverExit = 0;
let out = "";
try {
  out = dockerExec(`${IN_CTR}/wave5-custody-driver.ts`);
} catch (e) {
  driverExit = e.status ?? 1;
  out = (e.stdout ?? "") + (e.stderr ?? "");
}
const lines = out.split("\n").filter((l) => l.startsWith("{"));
const seen = new Map();
for (const line of lines) {
  try {
    const row = JSON.parse(line);
    seen.set(row.scene, row);
  } catch {}
}
const required = [
  "mesh-sync",
  "s1-gate-off-raw",
  "s2-reader-raw-tolerance",
  "s3-gate-on-wrapped",
  "s4-backup-immunity",
  "s5-migration-rewrap",
  "s6-no-mesh-typed-error",
  "s7-envelope-roundtrip",
  "s8-xlang-plant",
  "teardown-zero-residue",
];
for (const scene of required) {
  const row = seen.get(scene);
  if (!row) {
    record(scene, false, "scene missing from driver output — harness defect or driver crash");
  } else {
    record(scene, row.ok === true, row.detail);
  }
}
if (seen.has("driver-fatal")) {
  record("driver-fatal", false, seen.get("driver-fatal").detail);
}

// ── cross-language custody — the python proof: open what the TS writer sealed
const xlangRef = seen.get("xlang-reference-key");
if (!xlangRef?.detail?.hex) {
  for (const scene of ["p1-python-opens-ts-blob", "p2-derivation-continuity", "p3-no-mesh-typed-error", "p4-python-envelope-roundtrip", "py-teardown-zero-residue"]) {
    record(scene, false, "xlang reference key missing — TS driver did not emit the transport scene");
  }
} else {
  const PY_CTR = "py_boilerplate-py";
  const PROBE = "/mnt/host/d/git/primebrick/_lanes/py/primebrick-us-v3/scripts/wave5_xlang_probe.py";
  let pyOut = "";
  try {
    pyOut = execFileSync(
      "docker",
      ["exec", PY_CTR, "python", PROBE, xlangRef.detail.hex, xlangRef.detail.material, String(xlangRef.detail.generation)],
      { encoding: "utf8", timeout: 120000, maxBuffer: 8 * 1024 * 1024 },
    );
  } catch (e) {
    pyOut = (e.stdout ?? "") + (e.stderr ?? "");
  }
  const pySeen = new Map();
  for (const line of pyOut.split(String.fromCharCode(10)).filter((l) => l.startsWith("{"))) {
    try {
      const row = JSON.parse(line);
      pySeen.set(row.scene, row);
    } catch {}
  }
  for (const scene of ["py-mesh-sync", "p1-python-opens-ts-blob", "p2-derivation-continuity", "p3-no-mesh-typed-error", "p4-python-envelope-roundtrip", "py-teardown-zero-residue"]) {
    const row = pySeen.get(scene);
    if (!row) {
      record(scene, false, "scene missing from python probe output — harness defect or probe crash");
    } else {
      record(scene, row.ok === true, row.detail);
    }
  }
  if (pySeen.has("py-driver-fatal")) {
    record("py-driver-fatal", false, pySeen.get("py-driver-fatal").detail);
  }
}

// ── live regression — the certified python brick still communicates on the bus
//     (heartbeat fresh in the shared registry: the encrypted lane carries it)
try {
  const out2 = execFileSync(
    "docker",
    [
      "exec",
      "postgres",
      "psql",
      "-U",
      "primebrick",
      "-d",
      "primebrick",
      "-tA",
      "-c",
      `SELECT count(*) FROM public.service_registry WHERE code='py_boilerplate' AND certified=true AND updated_at > now() - interval '3 minutes'`,
    ],
    { encoding: "utf8", timeout: 20000 },
  ).trim();
  record("live-pybrick-bus-operational", out2 === "1", { fresh_heartbeat_rows: out2 });
} catch (e) {
  record("live-pybrick-bus-operational", false, `probe failed: ${String(e.message ?? e).slice(0, 120)}`);
}

const pass = results.filter((r) => r.ok).length;
const fail = results.filter((r) => !r.ok).length;
console.log(`\n== VERDICT: ${pass}/${pass + fail} PASS ${fail > 0 ? `(${fail} FAIL)` : "— GREEN"} ==`);
process.exit(fail > 0 ? 1 : 0);
