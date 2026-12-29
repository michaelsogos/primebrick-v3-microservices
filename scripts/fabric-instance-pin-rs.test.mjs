/**
 * SPEC — fabric instance-pin, RUST brick citizenship (lane rs, wave RS-W44).
 *
 * END-USER RESULT UNDER TEST (mirrors the mother scenario of
 * scripts/fabric-instance-pin.test.mjs, adapted to the planes that exist
 * for the rust brick TODAY):
 *   rs_boilerplate serves the platform as a lane dev instance. A second
 *   replica boots beside it — a scaling event, a test fixture, an accident:
 *   the doctrine says these are the SAME shape.
 *   1. Both replicas register online with DISTINCT self-evident instance
 *      identities — the pin-targeting data the fabric relies on.
 *   2. Each replica serves its own /health at its own advertised address,
 *      intra-fabric, carrying exactly its own instance_id.
 *   3. Killing one replica is absorbed: the survivor keeps serving, the
 *      dead row converges offline/stale and never hijacks the live one.
 *
 * PLANE HONESTY — what this spec does NOT measure, and why:
 *   - NATS pin shadows (pin.<instance>.<subject> subscriptions): the rust
 *     lane has NO business NATS handlers yet (entity/event subscriptions are
 *     the P4 surface). Shadow subscriptions without handlers are dead
 *     machinery — worse than absent. The grammar port (pin_subject_for,
 *     sdk-rs instance_identity.rs) is committed and unit-tested; the mother
 *     cases 3/4/5/6/10 enter THIS spec when P4 lands.
 *   - Proxy user-plane pinning (x-pb-instance-pin through /svc/): the BE
 *     proxy is the public user ingress — authentication is the design, not
 *     an obstacle (measured 2026-12-27: even vault-signed internal callers
     receive 401 AUTH_TOKEN_MISSING on /svc/). That plane lives in the e2e
 *     user-session world exactly as the mother's decomposition ratified
 *     (arch-dynamic-port-fabric.md R.11).
 *
 * REPLICA SHAPE: the lane replica copies the live dev instance shape
 * (image/mounts/env/cmd) exactly like the mother copies the platform herald —
 * plus the one deployment truth that differs: the orchestrator-injected
 * advertise URL carrying the replica's own fabric-DNS name. No host ports:
 * internal bricks publish nothing since the 12-19 doctrine ratification —
 * the mother's host-side cases 7/9 become the intra-fabric plane here.
 *
 * RED SENSITIVITY: the wave implemented before specifying (user-corrected
 * course, ledgered). Sensitivity is proven by mutation: flip the distinctness
 * expectation and the spec MUST fail — executed in session, ledgered.
 *
 * Run: node scripts/fabric-instance-pin-rs.test.mjs  (host; infra +
 * rs-boilerplate-rs dev instance up)
 */
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const NET = "primebrick-infra-net";
const DEV = "rs-boilerplate-rs";
const LANE = `rs-pinprobe-${Date.now().toString(36)}`;

const shq = (bin, args) => execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function psql(sql) {
  return shq("docker", ["exec", "primebrick-postgres-18", "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c", sql]);
}
function shortId(container) {
  return shq("docker", ["inspect", container, "--format", "{{.Id}}"]).slice(0, 12);
}

/**
 * Direct intra-fabric health probe. The vehicle is the fabric-http probe
 * binary inside the dev instance itself (vault-keyed caller, governed
 * harness of the brick — health itself is open, the signed caller is simply
 * the uniform vehicle). Returns { status, body }.
 */
function fabricHealthProbe(url) {
  const out = shq("docker", ["exec", DEV, "target/debug/fabric-http", url]);
  const nl = out.indexOf("\n");
  return { status: Number(out.slice(0, nl)), body: JSON.parse(out.slice(nl + 1)) };
}

function onlineRows() {
  const out = psql("select instance_id || '|' || base_url from public.service_registry where code='rs_boilerplate' and status='online' and deleted_at is null");
  return out.split("\n").filter(Boolean).map((line) => {
    const [instance_id, base_url] = line.split("|");
    return { instance_id, base_url };
  });
}

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push(["PASS", name]);
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push(["FAIL", name, err.message]);
    console.log(`FAIL  ${name} — ${String(err.message).split("\n")[0]}`);
  }
}

async function main() {
  console.log("=== fabric instance-pin spec — rust brick citizenship (RS-W44) ===");
  let laneStarted = false;
  let devIid = "";
  let laneIid = "";
  const laneAdvertise = `http://${LANE}:3021`;

  try {
    // ── 0. preconditions ────────────────────────────────────────────────
    const devUp = shq("docker", ["ps", "--filter", `name=^${DEV}$`, "--format", "{{.Names}}"]);
    assert.equal(devUp, DEV, `${DEV} must be running — the lane dev instance is the platform-shaped replica`);
    devIid = shortId(DEV);

    // ── 1. a second replica boots beside the dev instance — the non-event ─
    // Replica-of shape: image/mounts/env/cmd copied from the live dev
    // instance, plus the one lane deployment truth — the orchestrator-
    // injected advertise URL carrying the replica's own fabric-DNS name.
    const img = shq("docker", ["inspect", DEV, "--format", "{{.Config.Image}}"]);
    const cmd = JSON.parse(shq("docker", ["inspect", DEV, "--format", "{{json .Config.Cmd}}"]));
    const workdir = shq("docker", ["inspect", DEV, "--format", "{{.Config.WorkingDir}}"]);
    const mounts = JSON.parse(shq("docker", ["inspect", DEV, "--format", "{{json .Mounts}}"]));
    console.log(`booting replica ${LANE} (advertise ${laneAdvertise})`);
    const runArgs = ["run", "-d", "--name", LANE, "--network", NET,
      "--label", "com.docker.compose.project=prime-bricks-dev",
      "--label", "com.primebrick.spec=instance-pin-rs"];
    for (const m of mounts) {
      runArgs.push("-v", `${m.Source}:${m.Destination}${m.RW ? "" : ":ro"}`);
    }
    runArgs.push(
      "-e", "NODE_ENV=production",
      "-e", "DATABASE_URL=postgres://primebrick:primebrick_dev@primebrick-postgres-18:5432/primebrick",
      "-e", `PRIMEBRICK_ADVERTISE_URL=${laneAdvertise}`,
      "--workdir", workdir,
      img, ...cmd,
    );
    shq("docker", runArgs);
    laneStarted = true;
    laneIid = shortId(LANE);

    // Wait for BOTH replicas registered online — premature assertions would
    // measure boot timing, never behavior. dev-watch compile is honest infra
    // time: warm target volume makes it a fingerprint scan, not a rebuild.
    let both = false;
    for (let i = 0; i < 120; i++) {
      let rows = [];
      try { rows = onlineRows(); } catch { /* pg hiccup — retry */ }
      const have = new Set(rows.map((r) => r.instance_id));
      if (have.has(devIid) && have.has(laneIid)) { both = true; break; }
      await sleep(2000);
    }
    if (!both) throw new Error(`replica never registered online — dev=${devIid} lane=${laneIid}`);

    // ── the cases ───────────────────────────────────────────────────────
    await check("1. both replicas online with DISTINCT instance_ids and base_urls", async () => {
      const rows = onlineRows();
      const ids = new Set(rows.map((r) => r.instance_id));
      const urls = new Set(rows.map((r) => r.base_url));
      assert.ok(ids.has(devIid), `dev instance ${devIid} not online`);
      assert.ok(ids.has(laneIid), `lane replica ${laneIid} not online`);
      assert.ok(urls.size >= 2, `base_urls must differ — got ${[...urls].join(", ")}`);
    });

    await check("2. lane advertise = the orchestrator-injected deploy truth, byte-exact", async () => {
      const rows = onlineRows();
      const lane = rows.find((r) => r.instance_id === laneIid);
      assert.ok(lane, "lane row missing");
      assert.equal(lane.base_url, laneAdvertise, `advertise drift: ${lane.base_url} ≠ ${laneAdvertise}`);
    });

    await check("3. instance_ids are the container-id prefixes — self-evidence by construction", async () => {
      assert.equal(devIid, shortId(DEV), "dev iid drifted");
      assert.equal(laneIid, shortId(LANE), "lane iid drifted");
      const rows = onlineRows();
      assert.ok(rows.some((r) => r.instance_id === devIid), "registry carries the dev container prefix");
      assert.ok(rows.some((r) => r.instance_id === laneIid), "registry carries the lane container prefix");
    });

    await check("4. dev replica /health intra-fabric carries exactly its own instance_id", async () => {
      const probe = fabricHealthProbe(`http://${DEV}:3021/health`);
      assert.equal(probe.status, 200, `health status ${probe.status}`);
      assert.equal(probe.body.instance_id, devIid, `health reports ${probe.body.instance_id}, expected ${devIid}`);
    });

    await check("5. lane replica /health intra-fabric carries exactly its own instance_id", async () => {
      // probe executes inside the DEV container but reaches the LANE address —
      // proof of intra-fabric reachability at the advertised fabric-DNS name.
      const probe = fabricHealthProbe(laneAdvertise + "/health");
      assert.equal(probe.status, 200, `health status ${probe.status}`);
      assert.equal(probe.body.instance_id, laneIid, `health reports ${probe.body.instance_id}, expected ${laneIid}`);
    });

    await check("6. health self-report == registry row, for BOTH replicas (pin-targeting consistency)", async () => {
      const rows = onlineRows();
      for (const [name, iid, host] of [["dev", devIid, DEV], ["lane", laneIid, LANE]]) {
        const row = rows.find((r) => r.instance_id === iid);
        assert.ok(row, `${name} registry row missing`);
        const probe = fabricHealthProbe(`http://${host}:3021/health`);
        assert.equal(probe.body.instance_id, row.instance_id, `${name}: health ${probe.body.instance_id} ≠ registry ${row.instance_id}`);
      }
    });

    await check("7. killing the lane replica is absorbed — the survivor keeps serving", async () => {
      shq("docker", ["rm", "-f", LANE]);
      laneStarted = false; // already destroyed — teardown must not double-free
      await sleep(1000);
      const probe = fabricHealthProbe(`http://${DEV}:3021/health`);
      assert.equal(probe.status, 200, "survivor stopped serving");
      assert.equal(probe.body.instance_id, devIid, "survivor identity drifted");
    });

    await check("8. the dead row converges offline/stale and never hijacks the survivor", async () => {
      // the registry heartbeat sweeper transits dead rows. Measured truth:
      // STALE_THRESHOLD_MS = 90_000 (be-v3 stale-detection-job.ts:29, 3x the
      // 30s heartbeat) plus the sweep job tick — the window sizes the real
      // platform convergence, never a wish.
      let converged = false;
      for (let i = 0; i < 110; i++) {
        const out = psql(`select status from public.service_registry where instance_id='${laneIid}'`);
        const status = out.trim();
        if (status === "offline" || status === "stale" || status === "") { converged = true; break; }
        await sleep(2000);
      }
      assert.ok(converged, `lane row never converged — still claims online for a dead container`);
      const rows = onlineRows();
      const dev = rows.find((r) => r.instance_id === devIid);
      assert.ok(dev, "survivor row vanished");
      assert.equal(dev.base_url, `http://${DEV}:3021`, "survivor advertise mutated");
    });

  } finally {
    if (laneStarted) {
      try { execFileSync("docker", ["rm", "-f", LANE], { stdio: "pipe" }); } catch { /* already gone */ }
    }
  }

  const passed = results.filter(([v]) => v === "PASS").length;
  const failed = results.filter(([v]) => v === "FAIL").length;
  console.log(`\n=== ${passed} PASS ${failed} FAIL ===`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(`spec infrastructure failure: ${err.message}`);
  process.exit(2);
});
