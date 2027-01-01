#!/usr/bin/env node
/**
 * wave-6 spec — volumi privati per-brick: identità runtime persistente.
 *
 * End-user contract measured on the live lane stack:
 *   1. TS persistence primitive (in-container driver, real filesystem):
 *      write-read continuity, first-boot race convergence, corrupt-file
 *      recovery, ephemeral fallback, file format contract;
 *   2. cross-language continuity: python adopts a TS-written identity file
 *      and vice versa — SAME fingerprint, because replicas/migrations never
 *      fork identity per language;
 *   3. live restart continuity — the REAL proof: recreate py_boilerplate
 *      through the governed machinery (dev-stack lane) and the fresh
 *      enrollment row carries the SAME runtime key fingerprint as before
 *      (pre-wave: a new identity every boot — 54 distinct fingerprints over
 *      61 enrollments measured live);
 *   4. volume shape: the brickstate named volume is mounted at the fixed
 *      path, the identity file is mode 600 inside it, nothing key-shaped
 *      exists in the shared lane tree, no other brick mounts the volume;
 *   5. regression — the brick re-certifies and heartbeats after recreation;
 *   6. zero residue.
 *
 * Doctrine: restart through the governed machinery ONLY (dev-stack lane —
 * MACHINERY.md §3), never hand-rolled docker. Driver import cost paid once
 * per batch (wave-4 harness lesson).
 */
import { execFileSync, execSync } from "node:child_process";

const TS_CONTAINER = process.env.WAVE6_TS_CONTAINER ?? "lancelot-py";
const PY_CONTAINER = process.env.WAVE6_PY_CONTAINER ?? "py_boilerplate-py";
const PY_BRICK = "py_boilerplate";
const LANE = "py";
const SCRIPTS_IN_CTR = "/mnt/host/d/git/primebrick/_lanes/py/primebrick-us-v3/scripts";
const DEVSTACK = "D:/git/primebrick/_lanes/py/primebrick-workspace/scripts/dev-stack.mjs";

const results = [];
function record(scene, ok, detail) {
  results.push({ scene, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${scene} — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
}

function dockerExec(container, script, timeoutMs = 430000) {
  // timeout INSIDE the container — a host-side kill leaves zombies (wave-4 lesson).
  return execFileSync(
    "docker",
    ["exec", container, "sh", "-c", `timeout 400 bun ${script}`],
    { encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 },
  );
}

function dockerExecPy(container, script, timeoutMs = 330000) {
  return execFileSync(
    "docker",
    ["exec", container, "sh", "-c", `timeout 300 python ${script}`],
    { encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 },
  );
}

function psql(sql) {
  return execFileSync(
    "docker",
    ["exec", "postgres", "psql", "-U", "primebrick", "-d", "primebrick", "-t", "-A", "-c", sql],
    { encoding: "utf8", timeout: 20000 },
  ).trim();
}

function runBatch(label, fn) {
  let out = "";
  try {
    out = fn();
  } catch (e) {
    out = (e.stdout ?? "") + (e.stderr ?? "");
  }
  const rows = new Map();
  for (const line of out.split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      const r = JSON.parse(line);
      rows.set(r.scene, r);
    } catch {}
  }
  return rows;
}

console.log("== wave-6 private volumes — RED/GREEN measurement ==\n");

// ═══ phase 1 — TS driver batch in-container ═══
console.log("── phase 1: TS persistence primitive (in-container)");
const tsRows = runBatch("ts", () => dockerExec(TS_CONTAINER, `${SCRIPTS_IN_CTR}/wave6-persistence-driver.ts`));
for (const scene of ["ts-write-read", "ts-race", "ts-corrupt", "ts-fallback", "ts-format", "ts-xlang-stage"]) {
  const r = tsRows.get(scene);
  if (!r) record(scene, false, "driver row missing");
  else record(scene, r.ok === true, Object.fromEntries(Object.entries(r).filter(([k]) => !["scene", "ok"].includes(k))));
}

// ═══ phase 2 — TS cross-process continuity ═══
console.log("── phase 2: TS cross-process continuity");
const XDIR = "/tmp/w6-xproc-fixed";
try {
  execFileSync("docker", ["exec", TS_CONTAINER, "sh", "-c", `rm -rf ${XDIR}`], { encoding: "utf8", timeout: 10000 });
} catch {}
const xw = runBatch("xw", () => dockerExec(TS_CONTAINER, `${SCRIPTS_IN_CTR}/wave6-persistence-driver.ts write ${XDIR}`));
const xr = runBatch("xr", () => dockerExec(TS_CONTAINER, `${SCRIPTS_IN_CTR}/wave6-persistence-driver.ts read ${XDIR}`));
const fpw = xw.get("ts-xproc-write")?.fingerprint;
const fpr = xr.get("ts-xproc-read")?.fingerprint;
record(
  "ts-cross-process",
  fpw !== undefined && fpw === fpr && xr.get("ts-xproc-read")?.persistence === "adopted-existing",
  { write: fpw?.slice(0, 16), read: fpr?.slice(0, 16), readPersistence: xr.get("ts-xproc-read")?.persistence },
);
try {
  execFileSync("docker", ["exec", TS_CONTAINER, "sh", "-c", `rm -rf ${XDIR}`], { encoding: "utf8", timeout: 10000 });
} catch {}

// ═══ phase 3 — python probe (mirror + py-reads-ts) ═══
console.log("── phase 3: python mirror + cross-language");
const pyRows = runBatch("py", () => dockerExecPy(PY_CONTAINER, `${SCRIPTS_IN_CTR}/wave6_xlang_probe.py`));
for (const scene of ["py-write-read", "py-race", "py-corrupt", "py-fallback", "py-format", "py-reads-ts", "py-stage"]) {
  const r = pyRows.get(scene);
  if (!r) record(scene, false, "probe row missing");
  else record(scene, r.ok === true, Object.fromEntries(Object.entries(r).filter(([k]) => !["scene", "ok"].includes(k))));
}

// ═══ phase 4 — TS reverse cross-language ═══
console.log("── phase 4: TS reads python-written identity");
const xvRows = runBatch("xv", () => dockerExec(TS_CONTAINER, `${SCRIPTS_IN_CTR}/wave6-persistence-driver.ts xlang-verify`));
const xv = xvRows.get("ts-reads-py");
if (!xv) record("ts-reads-py", false, "driver row missing");
else record("ts-reads-py", xv.ok === true, Object.fromEntries(Object.entries(xv).filter(([k]) => !["scene", "ok"].includes(k))));

// ═══ phase 5 — live restart continuity through the governed machinery ═══
console.log("── phase 5: live restart continuity (dev-stack lane recreate)");
let fpBefore = "";
try {
  fpBefore = psql(
    `select runtime_key_fingerprint from galahad.brick_enrollments where module_code='${PY_BRICK}' and outcome='issued' order by created_at desc limit 1`,
  );
} catch (e) {
  record("live-restart-continuity", false, `baseline query: ${String(e.message ?? e).split("\n")[0]}`);
}
const rowsBefore = Number(psql(`select count(*) from galahad.brick_enrollments where module_code='${PY_BRICK}' and outcome='issued'`) || "0");

let recreateOk = true;
let recreateErr = "";
try {
  execFileSync("node", [DEVSTACK, "lane", PY_BRICK, LANE], { encoding: "utf8", timeout: 180000 });
} catch (e) {
  recreateOk = false;
  recreateErr = String(e.message ?? e).split("\n").slice(0, 2).join(" ");
}

let fpAfter = "";
if (recreateOk) {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    try {
      const count = Number(psql(`select count(*) from galahad.brick_enrollments where module_code='${PY_BRICK}' and outcome='issued'`) || "0");
      if (count > rowsBefore) {
        fpAfter = psql(
          `select runtime_key_fingerprint from galahad.brick_enrollments where module_code='${PY_BRICK}' and outcome='issued' order by created_at desc limit 1`,
        );
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 4000));
  }
}

record(
  "live-restart-continuity",
  recreateOk && fpBefore !== "" && fpAfter !== "" && fpBefore === fpAfter,
  recreateOk
    ? { before: fpBefore.slice(0, 16), after: fpAfter.slice(0, 16), same: fpBefore === fpAfter, enrolledAgain: fpAfter !== "" }
    : `machinery recreate failed: ${recreateErr}`,
);

// ═══ phase 6 — volume shape on the live brick ═══
console.log("── phase 6: volume shape census");
let mounts = "";
try {
  mounts = execFileSync("docker", ["inspect", `${PY_BRICK}-${LANE}`, "--format", "{{range .Mounts}}{{.Name}}|{{.Destination}}|{{println}}{{end}}"], {
    encoding: "utf8",
    timeout: 10000,
  });
} catch (e) {
  record("volume-shape", false, `inspect: ${String(e.message ?? e).split("\n")[0]}`);
}
const expectedVol = `primebrick-brickstate-${PY_BRICK}`;
const hasVolMount = mounts.split("\n").some((l) => l.startsWith(`${expectedVol}|/var/lib/primebrick/brick-state`));

let fileFacts = { exists: false, mode600: false };
if (hasVolMount) {
  try {
    const out = execFileSync(
      "docker",
      ["exec", `${PY_BRICK}-${LANE}`, "sh", "-c", "stat -c '%a' /var/lib/primebrick/brick-state/runtime-identity.json 2>/dev/null || echo MISSING"],
      { encoding: "utf8", timeout: 10000 },
    ).trim();
    fileFacts = { exists: out !== "MISSING", mode600: out === "600" };
  } catch {}
}

let laneTreeClean = true;
try {
  const found = execFileSync(
    "docker",
    ["exec", `${PY_BRICK}-${LANE}`, "sh", "-c", "find /mnt/host/d/git/primebrick/_lanes/py/primebrick-us-v3/py-boilerplate /mnt/host/d/git/primebrick/_lanes/py/primebrick-v3-sdk-py /mnt/host/d/git/primebrick/_lanes/py/primebrick-v3-sdk -maxdepth 5 -name runtime-identity.json 2>/dev/null | head -3"],
    { encoding: "utf8", timeout: 120000 },
  ).trim();
  laneTreeClean = found === "";
} catch {
  laneTreeClean = false;
}

// cross-mount census: no OTHER lane brick mounts this brick's volume
let crossMounted = [];
for (const other of [`lancelot-${LANE}`, `galahad-${LANE}`]) {
  try {
    const om = execFileSync("docker", ["inspect", other, "--format", "{{range .Mounts}}{{.Name}}{{println}}{{end}}"], {
      encoding: "utf8",
      timeout: 10000,
    });
    if (om.split("\n").includes(expectedVol)) crossMounted.push(other);
  } catch {}
}

record(
  "volume-shape",
  hasVolMount && fileFacts.exists && fileFacts.mode600 && laneTreeClean && crossMounted.length === 0,
  { volMount: hasVolMount, file: fileFacts, laneTreeClean, crossMounted },
);

// ═══ phase 7 — regression: re-certified and heartbeating ═══
console.log("── phase 7: certification regression");
// the end-user truth is CONVERGENCE, not instantaneous state: a restart
// re-registers uncertified first (enrollment is async by construction, never
// a boot gate) and certified flips when the first signed heartbeat lands —
// the honest measurement waits for the convergence window, never samples a
// random instant inside it.
let regOk = false;
let regDetail = {};
const regDeadline = Date.now() + 240000;
for (;;) {
  try {
    const row = psql(
      `select certified, floor(extract(epoch from now()-last_health_check_at))::int from public.service_registry where code='${PY_BRICK}' and deleted_at is null limit 1`,
    );
    const [certified, age] = row.split("|");
    regOk = certified === "t" && Number(age) < 180;
    regDetail = { certified, healthCheckAgeS: age };
    if (regOk) break;
  } catch (e) {
    regDetail = { error: String(e.message ?? e).split("\n")[0] };
  }
  if (Date.now() >= regDeadline) break;
  await new Promise((r) => setTimeout(r, 8000));
}
record("live-certified-regression", regOk, regDetail);

// ═══ phase 8 — zero residue ═══
console.log("── phase 8: zero residue");
let residueClean = true;
let residueDetail = {};
try {
  const keys = execFileSync(
    "docker",
    ["exec", "redis", "redis-cli", "--scan", "--pattern", "spec:wave6:*"],
    { encoding: "utf8", timeout: 10000 },
  ).trim();
  if (keys) {
    for (const k of keys.split("\n").filter((x) => x.trim())) {
      execFileSync("docker", ["exec", "redis", "redis-cli", "DEL", k.trim()], { encoding: "utf8", timeout: 10000 });
    }
  }
  const after = execFileSync(
    "docker",
    ["exec", "redis", "redis-cli", "--scan", "--pattern", "spec:wave6:*"],
    { encoding: "utf8", timeout: 10000 },
  ).trim();
  residueClean = after === "";
  residueDetail = { stagedKeysCleaned: keys ? keys.split("\n").length : 0, residueAfter: after === "" };
} catch (e) {
  residueClean = false;
  residueDetail = { error: String(e.message ?? e).split("\n")[0] };
}
record("zero-residue", residueClean, residueDetail);

// ═══ verdict ═══
const pass = results.filter((r) => r.ok).length;
console.log(`\n== VERDICT: ${pass}/${results.length} ${pass === results.length ? "PASS — GREEN" : "FAIL — RED"} ==`);
process.exit(pass === results.length ? 0 : 1);
