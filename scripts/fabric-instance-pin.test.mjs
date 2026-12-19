/**
 * SPEC — fabric instance-pin (lane arch-dynamic-port-fabric, slice S1).
 *
 * END-USER RESULT UNDER TEST (the mother scenario, user-ratified):
 *   herald serves the platform. A second herald boots beside it — a lane, a
 *   scaling event, an accident: the doctrine says these are the SAME shape.
 *   1. The system NEVER breaks: both instances register, work distributes,
 *      killing either one is absorbed without consumer-visible errors.
 *   2. A test can FORCE deliverability to its own instance — pinned traffic
 *      reaches ONLY that instance, on NATS and on HTTP, while everything
 *      unpinned keeps behaving exactly like production.
 *
 * Drive paths (all empirically validated 2026-12-19, ledger R.10):
 *   NATS — herald/scripts/fabric-publish.mjs executed inside the platform
 *     container: genuine sealed envelope (vault key material), system-process
 *     identity serialized into the envelope (the machine door the routes
 *     declare), consumption evidence = the service's own outcome message on
 *     herald.response.<request_id> — immune to log-level filtering.
 *   HTTP — herald/scripts/fabric-http.mjs: internal proof-of-possession
 *     signature through the BE proxy (internal class — unsigned gets 401).
 * Attribution of pinned delivery is BY CONSTRUCTION: NATS routes exact
 * subjects, only the pinned instance subscribes pin.<id>.*, so consumption
 * evidence can only mean that instance. The per-plane ghost probes prove
 * the negative: unpinnable traffic vanishes, never silently reroutes.
 *
 * Run: node scripts/fabric-instance-pin.test.mjs  (host; infra + herald-dev up)
 */
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import net from "node:net";

const NET = "primebrick-infra-net";
const PLATFORM = "primebrick-herald-dev";
const PUBLISH_SCRIPT = "/mnt/host/d/git/primebrick/primebrick-us-v3/herald/scripts/fabric-publish.mjs";
const HTTP_SCRIPT = "/mnt/host/d/git/primebrick/primebrick-us-v3/herald/scripts/fabric-http.mjs";
const BE_INTERNAL = "http://host.docker.internal:3001";
const LANE = `herald-pin-lane-${Date.now().toString(36)}`;
const probe = (tag) => `pinprobe-${tag}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;

const shq = (bin, args) => execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function psql(sql) {
  return shq("docker", ["exec", "primebrick-postgres-18", "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c", sql]);
}
function shortId(container) {
  return shq("docker", ["inspect", container, "--format", "{{.Id}}"]).slice(0, 12);
}

/**
 * Publish through the governed harness inside the platform container.
 * Returns { consumed, count, out } — consumed=false means NO instance
 * produced the outcome message within the harness window (exit code 3).
 */
function fabricPublish(subject, requestId, mode) {
  const payload = JSON.stringify({
    request_id: requestId,
    template_code: "pinprobe-nonexistent",
    to: ["pinprobe@example.com"],
  });
  try {
    const out = shq("docker", ["exec", PLATFORM, "bun", PUBLISH_SCRIPT, subject, mode, payload, "--await-response"]);
    const count = Number(/count=(\d+)/.exec(out)?.[1] ?? 0);
    return { consumed: true, count, out };
  } catch (err) {
    const out = `${err.stdout ?? ""}${err.stderr ?? ""}`;
    if (out.includes("response-absent")) return { consumed: false, count: 0, out };
    throw new Error(`fabric-publish harness failure: ${out.split("\n").slice(0, 3).join(" | ")}`);
  }
}

/** Signed internal HTTP GET through the BE proxy, from inside the fabric. */
function fabricHttp(path, pin) {
  const args = ["exec", PLATFORM, "bun", HTTP_SCRIPT, `${BE_INTERNAL}${path}`];
  if (pin) args.push(pin);
  try {
    const out = shq("docker", args);
    const [status, ...rest] = out.split("\n");
    return { status: status.trim(), body: rest.join("\n") };
  } catch (err) {
    throw new Error(`fabric-http harness failure: ${String(err.stderr ?? err.message).split("\n")[0]}`);
  }
}

/** A free host port for the lane container publishing (docker revalidates atomically). */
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
  console.log("=== fabric instance-pin spec (S1) ===");
  let laneStarted = false;

  try {
    // ── 0. preconditions ────────────────────────────────────────────────
    const platformUp = shq("docker", ["ps", "--filter", `name=^${PLATFORM}$`, "--format", "{{.Names}}"]);
    assert.equal(platformUp, PLATFORM, `${PLATFORM} must be running — start the dev stack first`);
    const platformIid = shortId(PLATFORM);

    // ── 1. a second herald boots beside the platform one — the non-event ─
    // Full replica of the platform container shape (image/mounts/env/cmd),
    // plus the two lane-specific deployment truths: a distinct published
    // host port and the orchestrator-injected advertise URL for it.
    const img = shq("docker", ["inspect", PLATFORM, "--format", "{{.Config.Image}}"]);
    const cmd = JSON.parse(shq("docker", ["inspect", PLATFORM, "--format", "{{json .Config.Cmd}}"]));
    const workdir = shq("docker", ["inspect", PLATFORM, "--format", "{{.Config.WorkingDir}}"]);
    const lanePort = await freePort();
    const advertise = `http://host.docker.internal:${lanePort}`;
    console.log(`booting lane herald ${LANE} on host port ${lanePort} (advertise ${advertise})`);
    shq("docker", [
      "run", "-d", "--name", LANE, "--network", NET,
      "-v", "D:/git/primebrick:/mnt/host/d/git/primebrick",
      "-e", "DATABASE_URL=postgres://primebrick:primebrick_dev@primebrick-postgres-18:5432/primebrick",
      "-e", "PRIMEBRICK_MIGRATION_TRUST=dev",
      "-e", "PRIMEBRICK_DEV_CONTAINER=1",
      "-e", `PRIMEBRICK_ADVERTISE_URL=${advertise}`,
      "-p", `${lanePort}:3008`,
      "--workdir", workdir,
      img, ...cmd,
    ]);
    laneStarted = true;

    // Wait for BOTH instances registered online with their instance ids.
    const laneIid = shortId(LANE);
    let rows = [];
    for (let i = 0; i < 90; i++) {
      let out = "";
      try {
        out = psql("select instance_id, base_url from public.service_registry where code='herald' and status='online' and deleted_at is null");
      } catch { /* pg hiccup — retry */ }
      rows = out.split("\n").filter(Boolean).map((l) => l.split("|"));
      const have = new Set(rows.map((r) => r[0]));
      if (have.has(platformIid) && have.has(laneIid)) break;
      await sleep(2000);
    }

    await check("both herald instances online in service_registry with DISTINCT base_urls", () => {
      const have = new Set(rows.map((r) => r[0]));
      assert.ok(have.has(platformIid), `platform instance ${platformIid} missing — rows: ${JSON.stringify(rows)}`);
      assert.ok(have.has(laneIid), `lane instance ${laneIid} missing — rows: ${JSON.stringify(rows)}`);
      const urls = rows.filter((r) => [platformIid, laneIid].includes(r[0])).map((r) => r[1]);
      assert.equal(new Set(urls).size, urls.length, `base_urls must differ: ${JSON.stringify(urls)}`);
    });

    await check("lane instance advertises its orchestrator-injected deployment truth", () => {
      const laneRow = rows.find((r) => r[0] === laneIid);
      assert.equal(laneRow?.[1], advertise, `lane base_url must be ${advertise}, got ${laneRow?.[1]}`);
    });

    // ── 2. unpinned traffic — exactly-once across the herd ──────────────
    await check("unpinned publish consumed exactly once across both instances", async () => {
      const p = probe("unpinned");
      const r = fabricPublish("herald.send.email", p, "durable");
      assert.ok(r.consumed, `no instance consumed the unpinned probe — ${r.out.split("\n")[0]}`);
      assert.equal(r.count, 1, `exactly-once violated: ${r.count} outcome messages`);
    });

    // ── 3. pinned traffic reaches the pinned instance — both directions ─
    await check("pin to the LANE instance is consumed (forced deliverability to the non-default replica)", async () => {
      const r = fabricPublish(`pin.${laneIid}.herald.send.email`, probe("pinlane"), "ephemeral");
      assert.ok(r.consumed, "lane-pinned probe vanished — shadow subscription broken");
      assert.equal(r.count, 1, `exactly-once violated on pinned path: ${r.count}`);
    });

    await check("pin to the PLATFORM instance is consumed", async () => {
      const r = fabricPublish(`pin.${platformIid}.herald.send.email`, probe("pinplat"), "ephemeral");
      assert.ok(r.consumed, "platform-pinned probe vanished — shadow subscription broken");
      assert.equal(r.count, 1, `exactly-once violated on pinned path: ${r.count}`);
    });

    await check("pin to a nonexistent instance is never consumed (no silent reroute)", async () => {
      const r = fabricPublish("pin.ghostdead99.herald.send.email", probe("ghost"), "ephemeral");
      assert.ok(!r.consumed, "ghost pin was consumed — the pin silently reroutes, false-green machinery");
    });

    // ── 4. HTTP pin through the BE proxy ────────────────────────────────
    await check("proxy pin to the LANE instance yields that instance's own response", async () => {
      const r = fabricHttp("/svc/herald/health", laneIid);
      assert.equal(r.status, "200", `pinned health must be 200, got ${r.status}: ${r.body.slice(0, 120)}`);
      assert.ok(r.body.includes(laneIid), `response must echo lane instance ${laneIid}: ${r.body.slice(0, 200)}`);
    });

    await check("proxy pin to the PLATFORM instance yields that instance's own response", async () => {
      const r = fabricHttp("/svc/herald/health", platformIid);
      assert.equal(r.status, "200", `pinned health must be 200, got ${r.status}: ${r.body.slice(0, 120)}`);
      assert.ok(r.body.includes(platformIid), `response must echo platform instance ${platformIid}: ${r.body.slice(0, 200)}`);
    });

    await check("proxy pin to unknown instance errors explicitly — never silent fallback", async () => {
      const r = fabricHttp("/svc/herald/health", "ghostdead99");
      assert.equal(r.status, "502", `expected explicit 502, got ${r.status}: ${r.body.slice(0, 120)}`);
      assert.ok(r.body.includes("PIN_INSTANCE_UNAVAILABLE"), `error must be the pin-specific one: ${r.body.slice(0, 160)}`);
    });

    // ── 5. killing one instance is absorbed — the doctrine invariant ────
    await check("kill the lane instance: unpinned traffic still consumed, zero errors", async () => {
      shq("docker", ["stop", LANE]);
      const r = fabricPublish("herald.send.email", probe("afterkill"), "durable");
      assert.ok(r.consumed, "after the kill nobody consumed the work — the doctrine invariant is broken");
      assert.equal(r.count, 1, `exactly-once violated after kill: ${r.count}`);
    });
  } finally {
    if (laneStarted) { try { shq("docker", ["rm", "-f", LANE]); } catch { /* already gone */ } }
  }

  const failed = results.filter((r) => r[0] === "FAIL");
  console.log(`\n=== ${results.length - failed.length}/${results.length} passed ===`);
  process.exit(failed.length ? 1 : 0);
}

main();
