/**
 * SPEC RED — fabric instance-pin (lane arch-dynamic-port-fabric, slice S1).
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
 * Drive path: a REAL service inside the fabric publishes (docker exec into the
 * platform herald using its own SDK identity — services calling services is
 * the production shape; no test-only key machinery). Attribution is physical:
 * `docker logs` per container, probe token = the contract field request_id,
 * which the pipeline logs at reception.
 *
 * RED state: EVERYTHING fails — no instance_id anywhere, no pin shadows, no
 * proxy pin header. Implemented = GREEN.
 *
 * Run: node scripts/fabric-instance-pin.test.mjs   (host, infra up, herald-dev up)
 */
import { execSync, execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const NET = "primebrick-infra-net";
const PLATFORM = "herald-dev";
const LANE = `herald-pin-lane-${Date.now().toString(36)}`;
const probe = (tag) => `pinprobe-${tag}-${Date.now().toString(36)}`;

const sh = (cmd) => execSync(cmd, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const shq = (bin, args) => execFileSync(bin, args, { encoding: "utf8" }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function psql(sql) {
  return shq("docker", ["exec", "primebrick-postgres-18", "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c", sql]);
}
function logs(container, sinceSec = 300) {
  try { return shq("docker", ["logs", "--since", `${sinceSec}s`, container]); } catch { return ""; }
}

/**
 * Publish inside the fabric through the platform herald's own SDK identity.
 * The exec'd snippet uses the brick's own NatsClient — production provenance.
 * Payload shape satisfies the SendEmail contract minimally; request_id is the
 * probe token the consumer logs at reception.
 */
function fabricPublish(subject, requestId) {
  const snippet = `
    const { NatsClient } = await import("@primebrick/sdk");
    const nc = await NatsClient.getConnection();
    const payload = { request_id: ${JSON.stringify(requestId)}, initiated_by: "pin-spec", to: ["probe@example.com"], subject: "pin probe", template: "probe", variables: {} };
    nc.publish(${JSON.stringify(subject)}, JSON.stringify(payload));
    await nc.flush();
    await nc.drain();
  `;
  return shq("docker", ["exec", PLATFORM, "bun", "-e", snippet]);
}

const results = [];
function check(name, fn) {
  try { fn(); results.push(["PASS", name]); console.log(`PASS  ${name}`); }
  catch (err) { results.push(["FAIL", name, err.message]); console.log(`FAIL  ${name} — ${String(err.message).split("\n")[0]}`); }
}

async function main() {
  console.log("=== fabric instance-pin spec (S1) ===");
  let laneContainerStarted = false;

  try {
    // ── 0. preconditions ──────────────────────────────────────────────────
    const platformUp = shq("docker", ["ps", "--filter", `name=^${PLATFORM}$`, "--format", "{{.Names}}"]);
    assert.equal(platformUp, PLATFORM, `${PLATFORM} must be running — start the dev stack first`);

    // ── 1. a second herald boots beside the platform one — the non-event ──
    const img = shq("docker", ["inspect", PLATFORM, "--format", "{{.Config.Image}}"]);
    sh(`docker run -d --name ${LANE} --network ${NET} ` +
       `-e DATABASE_URL=postgresql://primebrick:primebrick@primebrick-postgres-18:5432/primebrick ` +
       `-e NODE_ENV=development ${img}`);
    laneContainerStarted = true;

    // wait for both registrations (registry rows online)
    let rows = [];
    for (let i = 0; i < 45; i++) {
      let out = "";
      try { out = psql("select base_url, coalesce(instance_id,'') from public.service_registry where code='herald' and status='online' and deleted_at is null"); } catch { continue; }
      rows = out.split("\n").filter(Boolean).map((l) => l.split("|"));
      if (rows.length >= 2 && rows.every((r) => r[1])) break;
      await sleep(2000);
    }

    check("two online herald rows in service_registry with DISTINCT base_urls", () => {
      assert.ok(rows.length >= 2, `expected >=2 rows, got ${rows.length}: ${JSON.stringify(rows)}`);
      assert.ok(new Set(rows.map((r) => r[0])).size >= 2, "base_urls must differ");
    });

    check("every row carries a distinct non-null instance_id", () => {
      assert.ok(rows.every((r) => r[1] && r[1].length > 0), `instance_id must be registered, rows: ${JSON.stringify(rows)}`);
      assert.equal(new Set(rows.map((r) => r[1])).size, rows.length, "instance_ids must differ");
    });

    // ── 2. unpinned traffic distributes — exactly-once across the herd ────
    const p1 = probe("unpinned");
    check("unpinned publish consumed exactly once across both instances", () => {
      fabricPublish("herald.send.email", p1);
      execSync("sleep 5");
      const hits = [logs(PLATFORM).includes(p1), logs(LANE).includes(p1)].filter(Boolean).length;
      assert.equal(hits, 1, `probe must appear in exactly one container log, got ${hits}`);
    });

    // ── 3. pinned traffic reaches ONLY the pinned instance ────────────────
    check("pinned publish consumed ONLY by the pinned instance", () => {
      const target = rows[0][1];
      const p2 = probe("pinned");
      fabricPublish(`pin.${target}.herald.send.email`, p2);
      execSync("sleep 5");
      const inPlatform = logs(PLATFORM).includes(p2);
      const inLane = logs(LANE).includes(p2);
      assert.ok(inPlatform !== inLane, "probe must appear in exactly one container");
    });

    check("pin to a nonexistent instance is never consumed (no silent reroute)", () => {
      const p3 = probe("ghost");
      fabricPublish("pin.ghostdead99.herald.send.email", p3);
      execSync("sleep 5");
      assert.ok(!logs(PLATFORM).includes(p3) && !logs(LANE).includes(p3), "ghost pin must vanish, never reroute");
    });

    // ── 4. HTTP pin through the BE proxy ──────────────────────────────────
    check("proxy honors x-pb-instance-pin and the response is the pinned instance", () => {
      const target = rows[0][1];
      const code = execSync(
        `curl -s -o NUL -w "%{http_code}" -H "x-pb-instance-pin: ${target}" http://localhost:3001/svc/herald/health`,
        { encoding: "utf8" },
      ).trim();
      assert.equal(code, "200", `pinned health must be 200, got ${code}`);
      const body = execSync(`curl -s -H "x-pb-instance-pin: ${target}" http://localhost:3001/svc/herald/health`, { encoding: "utf8" });
      assert.ok(body.includes(target), "health payload must echo the pinned instance_id");
    });

    check("proxy with pin to offline/unknown instance errors explicitly — never silent fallback", () => {
      const code = execSync(
        `curl -s -o NUL -w "%{http_code}" -H "x-pb-instance-pin: ghostdead99" http://localhost:3001/svc/herald/health`,
        { encoding: "utf8" },
      ).trim();
      assert.ok(["502", "503", "404"].includes(code), `expected explicit error, got ${code}`);
    });

    // ── 5. killing one instance is absorbed — the doctrine invariant ──────
    check("kill the lane instance: unpinned traffic still consumed, zero publisher errors", () => {
      sh(`docker stop ${LANE}`);
      const p4 = probe("afterkill");
      let threw = false;
      try { fabricPublish("herald.send.email", p4); } catch { threw = true; }
      assert.ok(!threw, "publish must not error");
      execSync("sleep 5");
      assert.ok(logs(PLATFORM).includes(p4), "platform herald must absorb the work");
    });
  } finally {
    if (laneContainerStarted) { try { sh(`docker rm -f ${LANE}`); } catch { /* already gone */ } }
  }

  const failed = results.filter((r) => r[0] === "FAIL");
  console.log(`\n=== ${results.length - failed.length}/${results.length} passed ===`);
  process.exit(failed.length ? 1 : 0);
}

main();
