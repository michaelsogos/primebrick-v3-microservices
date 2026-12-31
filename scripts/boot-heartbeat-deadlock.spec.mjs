/**
 * boot-heartbeat-deadlock.spec.mjs — END-USER contract: a healthy brick boot
 * must COMPLETE — callable-census re-registration, heartbeat loop started,
 * registry row online. Regression harness for the deferredOnReady circular
 * self-wait deadlock (security-lane forensics 2026-12-31: the boot closure's
 * second register health-checks, the healthcheck runs migration recovery,
 * recovery awaits the very init closure it is inside — promise awaiting
 * itself, boot freezes silent after the first registration, zero heartbeats
 * ever, the whole fleet rots stale while every container looks healthy).
 *
 * The measurement is what the platform sees, never internals:
 *   1. the brick boot produces TWO successful registrations (the initial one
 *      plus the callable-census one inside the boot closure)
 *   2. heartbeats flow end-to-end: the registry row for the brick carries a
 *      fresh last_health_check_at (the gateway consumed them — registrations
 *      alone cannot freshen it, RED measured the row stale mid-deadlock)
 *
 * Driver shape: recreates the lane brick container via the governed
 * machinery (dev-stack lane <brick> <slug> — rm+run fresh, never docker
 * restart which MACHINERY §3 forbids), the dev-stack lane instance,
 * governed machinery shape), then polls docker logs + the registry over the
 * real PG. RED at writing: the deadlock freezes every boot after the first
 * registration — checkpoint 1 never arrives.
 */
import { execFileSync, spawnSync } from "node:child_process";

const BRICK_NAME = process.env.SPEC_BRICK_NAME ?? "bedivere";
const SLUG = process.env.SPEC_LANE_SLUG ?? "security";
const BRICK = process.env.SPEC_BRICK ?? `${BRICK_NAME}-${SLUG}`;
const SERVICE_CODE = process.env.SPEC_SERVICE_CODE ?? BRICK_NAME;
// dev-stack.mjs resolves sibling-of-us-v3 in BOTH geometries (machine root and
// lane constellation root) — the spec never hardcodes the lane path
const DEVSTACK = new URL("../../primebrick-workspace/scripts/dev-stack.mjs", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const BOOT_BUDGET_MS = 420000;

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}
function shNoThrow(cmd, args) {
  // docker logs separates the container streams: stdout lines land on the CLI
  // stdout but stderr lines (dev-watch control output included) land on the
  // CLI stderr — capturing stdout alone makes boot markers invisible
  // (measured failure mode: countBoots permanently zero).
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 30000, maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, out: String(r.stdout ?? "") + String(r.stderr ?? "") };
}
function stripAnsi(s) {
  return s.replace(/\x1b\[[0-9;]*m/g, "");
}
function logs() {
  const r = shNoThrow("docker", ["logs", BRICK, "--since", "10m"]);
  return stripAnsi((r.out ?? "") + "");
}
function psql(sql) {
  return shNoThrow("docker", ["exec", "postgres", "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c", sql]).out;
}
function sleepSync(ms) {
  execFileSync("node", ["-e", `setTimeout(()=>{},${ms})`], { encoding: "utf8", timeout: ms + 5000 });
}

async function main() {
  const ps = shNoThrow("docker", ["inspect", BRICK, "--format", "{{.State.Status}}"]);
  if (!ps.ok || ps.out.trim() !== "running") {
    console.log(`spec infra failure: ${BRICK} not running — ${ps.out.slice(-200)}`);
    process.exit(2);
  }

  console.log(`— restart ${BRICK} and watch the boot (budget ${BOOT_BUDGET_MS / 1000}s)`);
  // Self-aligning measurement window: at each poll --since covers exactly the
  // post-restart segment (plus a 2s margin), so pre-restart registrations can
  // never contaminate the count — no per-boot anchoring needed. Anchoring on
  // the dev-watch 'starting bun' marker is impossible because spawnSync
  // captures stdout/stderr in separate buffers and concatenation destroys the
  // interleaving (measured failure mode: lastIndexOf found the marker at the
  // tail of the stderr block, slicing away every registration line — the spec
  // measured registrations=0 on a boot that had completed).
  // Governed recreation (MACHINERY §3):  is FORBIDDEN — it
  // skips recreation and invalidations. The canonical form is dev-stack lane
  // <brick> <slug> which rm -f + re-runs the container fresh.
  execFileSync("node", [DEVSTACK, "lane", BRICK_NAME, SLUG], { encoding: "utf8", timeout: 120000 });
  const t0 = Date.now();

  let sawSecondRegister = false;
  let sawOnlineRow = false;
  let registrations = 0;
  let detail = "";

  while (Date.now() - t0 < BOOT_BUDGET_MS) {
    const elapsedS = Math.ceil((Date.now() - t0) / 1000) + 2;
    const window = stripAnsi(shNoThrow("docker", ["logs", BRICK, "--since", `${elapsedS}s`]).out ?? "");
    // "successfully registered" appears once per completed register() handshake:
    // exactly ONE in a deadlocked boot (the second dies inside the circular
    // wait), TWO once the boot completes the callable-census re-registration.
    registrations = (window.match(/successfully registered/g) ?? []).length;
    sawSecondRegister = registrations >= 2;
    // heartbeat end-to-end evidence: the gateway consumed a heartbeat for this
    // brick — registrations alone cannot freshen last_health_check_at (RED
    // measured the row stale while registrations completed).
    const row = psql(`SELECT count(*) FROM public.service_registry WHERE code='${SERVICE_CODE}' AND last_health_check_at > now() - interval '90 seconds'`);
    sawOnlineRow = row.trim() !== "" && parseInt(row.trim(), 10) > 0;
    detail = `registrations=${registrations} online_row=${sawOnlineRow} elapsed=${Math.round((Date.now() - t0) / 1000)}s`;
    if (sawSecondRegister && sawOnlineRow) break;
    sleepSync(5000);
  }

  record("C1 boot completes the callable-census second registration", sawSecondRegister, detail);
  record("C2 heartbeat loop flows end-to-end (registry row heartbeat-fresh within 90s)", sawOnlineRow, detail);

  const pass = results.filter((r) => r.ok).length;
  console.log(`\n${pass}/${results.length} PASS — ${results.length - pass} FAIL`);
  process.exit(results.length - pass > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error("spec infra failure:", e.message ?? e);
  process.exit(2);
});
