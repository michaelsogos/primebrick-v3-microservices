#!/usr/bin/env node
/**
 * SPEC - fabric job-pin (lane arch-dynamic-port-fabric, slice S2 ratificata Q-B).
 *
 * END-USER RESULT UNDER TEST (the lane-developer scenario):
 *   A trigger chain - domain event -> chancellor dispatch -> JobForwardEnvelope
 *   -> due-forwarder -> callable - can be PINNED to exactly one instance of the
 *   callable brick. The pin enters with the event (header x-pb-instance-pin,
 *   the same grammar as the HTTP plane), travels INSIDE the envelope, and the
 *   forwarder honors it by rewriting the final subject to pin.<instance>.*.
 *   Everything unpinned keeps production semantics untouched.
 *
 * CONSUMPTION EVIDENCE PROTOCOL - chancellor.job_runs truth, never message
 *   conventions: the forwarder inserts the run row (status "dispatched")
 *   BEFORE republishing; the callable's transport middleware then reports
 *   the execution outcome and the row leaves "dispatched" (succeeded/failed).
 *   Consumption == the row reaches a terminal state. A fire nobody consumes
 *   stays "dispatched" for the whole spec window (the lost-sweeper acts in
 *   minutes, far beyond it). This protocol is uniform across door shapes -
 *   validation denials, handler errors, success all count as consumption.
 *
 * RED/GREEN discriminator: fire 3 (bogus pin). Before the implementation the
 * forwarder ignores the pin field, publishes to the plain target, herald
 * consumes, the row turns terminal - non-consumption can never happen.
 * After, the rewritten subject has no subscriber and the fire is honestly
 * lost - the row never leaves "dispatched".
 *
 * Probe target: herald.notify - the machine door designed for trigger lanes
 * (herald.send.email is the HUMAN door: a system-lane dispatch carries no
 * user context and is denied BY DESIGN - "that IS the governance"). The
 * probe template is deliberately nonexistent: execution always fails AFTER
 * consumption, so no real email ever leaves and terminal state still proves
 * the intake. Run: node scripts/fabric-job-pin.test.mjs  (host; infra +
 * herald-dev up)
 */
import { execFileSync, spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import net from "node:net";

const NET = "primebrick-infra-net";
const PLATFORM = "primebrick-herald-dev";
const TS = Date.now().toString(36);
const LANE = `herald-jobpin-lane-${TS}`;
const JOBKEY = `pinprobe${TS}`;
const EVENT_SUBJECT = `probe.jobpin.${TS}`;
const TARGET = "herald.notify";
const BOGUS_PIN = "000000000000";
const TERMINAL_POLL_MS = 12000;
const PUBLISH = "/mnt/host/d/git/primebrick/primebrick-us-v3/herald/scripts/fabric-publish.mjs";
const MATERIALIZE = "/mnt/host/d/git/primebrick/primebrick-us-v3/herald/scripts/fabric-job-materialize.mjs";

const shq = (bin, args) => execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function psql(sql) {
  return shq("docker", ["exec", "primebrick-postgres-18", "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c", sql]);
}
function shortId(container) {
  return shq("docker", ["inspect", container, "--format", "{{.Id}}"]).slice(0, 12);
}
async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** In-container governed harness execution - genuine sealed provenance. */
function harness(script, ...args) {
  return shq("docker", ["exec", PLATFORM, "bun", script, ...args]);
}

/** Run rows of the probe trigger, oldest first - the dispatch truth. */
function runRows() {
  const out = psql(
    `select r.status, r.error_code from chancellor.job_runs r join chancellor.job_triggers t on t.uuid = r.trigger_uuid where t.system_key = 'herald.${JOBKEY}' order by r.created_at`,
  );
  return out.split("\n").filter(Boolean).map((line) => {
    const [status, error_code] = line.split("|");
    return { status, error_code };
  });
}

/**
 * Fire one probe event and return the run row it produced, once the row
 * either reaches a terminal state or the window closes. Correlation is
 * positional: fires are serialized inside the spec, so the row at index
 * rowsBefore belongs to this fire. consumed = the row left "dispatched".
 */
async function fire(pinHeader, rowsBefore) {
  const payload = JSON.stringify({
    request_id: `jobpin-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    template_code: "pinprobe-nonexistent",
    to: ["probe@example.invalid"],
  });
  const args = [EVENT_SUBJECT, "ephemeral", payload];
  if (pinHeader) args.push("--header", `x-pb-instance-pin=${pinHeader}`);
  const run = spawnSync("docker", ["exec", PLATFORM, "bun", PUBLISH, ...args], { encoding: "utf8" });
  const out = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  if (run.status !== 0) {
    throw new Error(`publish harness itself failed (exit ${run.status}): ${out.split("\n")[0]}`);
  }
  // The row appears at dispatch time - before any consumption. Its very
  // existence proves event -> trigger -> envelope -> forwarder; absence
  // means the chain broke upstream, which is a different failure than pin.
  let rows = runRows();
  for (let i = 0; i < 40 && rows.length <= rowsBefore; i++) {
    await sleep(500);
    rows = runRows();
  }
  assert.ok(rows.length > rowsBefore, `no run row appeared within 20s - the chain broke BEFORE the forward (event->trigger->envelope)`);
  for (let i = 0; i < TERMINAL_POLL_MS / 500; i++) {
    rows = runRows();
    const mine = rows[rowsBefore];
    if (mine.status !== "dispatched") return { ...mine, consumed: true };
    await sleep(500);
  }
  const mine = runRows()[rowsBefore];
  return { ...mine, consumed: false };
}

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push(["PASS", name]);
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push(["FAIL", name, err.message]);
    console.log(`FAIL  ${name} - ${String(err.message).split("\n")[0]}`);
  }
}

let laneStarted = false;
let declared = false;
let platformIid = "";
let laneIid = "";
try {
  const platformUp = shq("docker", ["ps", "--filter", `name=^${PLATFORM}$`, "--format", "{{.Names}}"]);
  assert.equal(platformUp, PLATFORM, `${PLATFORM} must be running - start the dev stack first`);
  platformIid = shortId(PLATFORM);

  // - 0. lane herald boots - replica-of-platform, mother-spec shape -
  const img = shq("docker", ["inspect", PLATFORM, "--format", "{{.Config.Image}}"]);
  const cmd = JSON.parse(shq("docker", ["inspect", PLATFORM, "--format", "{{json .Config.Cmd}}"]));
  const workdir = shq("docker", ["inspect", PLATFORM, "--format", "{{.Config.WorkingDir}}"]);
  const lanePort = await freePort();
  shq("docker", [
    "run", "-d", "--name", LANE, "--network", NET,
    "-v", "D:/git/primebrick:/mnt/host/d/git/primebrick",
    "-e", "DATABASE_URL=postgres://primebrick:primebrick_dev@primebrick-postgres-18:5432/primebrick",
    "-e", "PRIMEBRICK_MIGRATION_TRUST=dev",
    "-e", "PRIMEBRICK_DEV_CONTAINER=1",
    "-e", `PRIMEBRICK_ADVERTISE_URL=http://host.docker.internal:${lanePort}`,
    "-p", `${lanePort}:3008`,
    "--workdir", workdir,
    img, ...cmd,
  ]);
  laneStarted = true;
  laneIid = shortId(LANE);
  console.log(`lane herald ${LANE} iid=${laneIid} - platform iid=${platformIid}`);

  let registered = false;
  for (let i = 0; i < 90; i++) {
    let out = "";
    try {
      out = psql("select instance_id from public.service_registry where code='herald' and status='online' and deleted_at is null");
    } catch { /* retry */ }
    const have = new Set(out.split("\n").filter(Boolean));
    if (have.has(platformIid) && have.has(laneIid)) { registered = true; break; }
    await sleep(2000);
  }
  assert.ok(registered, "lane herald never registered online");

  // - 1. probe system-job materialized through the governed control plane -
  await check("probe system-job materializes (event -> herald.notify)", async () => {
    const out = harness(MATERIALIZE, "declare", JOBKEY, EVENT_SUBJECT, TARGET);
    assert.ok(out.includes("inserted") || out.includes("updated") || out.includes("unchanged"), `materialize: ${out.split("\n")[0]}`);
    declared = true;
    await sleep(4000); // binding is refreshTrigger-derived - one beat to bind
  });

  // - 2. pin to the lane instance - consumed (only the lane can) -
  await check("event pinned to lane instance -> consumed", async () => {
    const before = runRows().length;
    const r = await fire(laneIid, before);
    assert.ok(r.consumed, `pinned-to-lane fire never consumed - row stuck ${r.status}`);
  });

  // - 3. bogus pin - honest loss, never silent reroute - THE DISCRIMINATOR
  await check("event pinned to nonexistent instance -> NEVER consumed (no silent reroute)", async () => {
    const before = runRows().length;
    const r = await fire(BOGUS_PIN, before);
    assert.ok(!r.consumed, `bogus-pin fire was CONSUMED (status ${r.status}/${r.error_code}) - the pin is ignored or silently rerouted`);
  });

  // - 4. unpinned control - production semantics intact -
  await check("unpinned fire consumed across the herd", async () => {
    const before = runRows().length;
    const r = await fire(null, before);
    assert.ok(r.consumed, `unpinned control fire never consumed - the chain itself is broken`);
  });

  // - 5. pin to the platform instance - symmetric selection proof -
  await check("event pinned to platform instance -> consumed", async () => {
    const before = runRows().length;
    const r = await fire(platformIid, before);
    assert.ok(r.consumed, `pinned-to-platform fire never consumed - row stuck ${r.status}`);
  });
} finally {
  if (declared) {
    try { harness(MATERIALIZE, "retract", JOBKEY); console.log("probe job retracted"); } catch (e) { console.log(`retract failed: ${e.message}`); }
  }
  if (laneStarted) {
    try { execFileSync("docker", ["rm", "-f", LANE], { stdio: "pipe" }); console.log("lane container removed"); } catch { /* gone */ }
  }
  try {
    // Probe hygiene: retract is the governed soft-delete, but probe rows
    // are spec-ephemeral by construction — hard-delete them (runs first,
    // the FK demands the order) so repeated spec runs never accumulate
    // disabled fossils in the jobs surfaces.
    psql(`delete from chancellor.job_runs where trigger_uuid in (select uuid from chancellor.job_triggers where system_key = 'herald.${JOBKEY}')`);
    psql(`delete from chancellor.job_triggers where system_key = 'herald.${JOBKEY}'`);
  } catch { /* hygiene best-effort */ }
}

const failed = results.filter((r) => r[0] === "FAIL");
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
