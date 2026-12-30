/**
 * SPEC — RS-H1 performance baseline: the END-USER contract of the measurement
 * report (piano rs RS-HARDENING design, 2026-12-30).
 *
 * END-USER RESULT UNDER TEST: a performance report exists that answers, with
 * real samples on the real docker stack, the question "the same logical brick
 * in rust / python / typescript — boot time, memory, latency, throughput".
 * The report is the deliverable the user reads; this spec is its contract:
 *
 *   1. the report file exists and parses (rs-perf-report.json in scripts/out);
 *   2. all three bricks are present: rs_boilerplate (rust), py_boilerplate
 *      (python), one declared typescript comparator — same logical brick for
 *      rs/py, declared entity-shape difference for the TS baseline;
 *   3. boot_ms / rss_idle_mb / rss_peak_mb: exactly 3 repetitions each per
 *      brick, every value a positive finite number (median is computed by
 *      the report consumer, never pre-collapsed — samples stay traceable);
 *   4. latency: three operation classes (create/read/update) with exact
 *      sample counts (create 200, read 1000, update 200), percentiles
 *      ordered p50 <= p95 <= p99, every value positive — never zero-filled;
 *   5. throughput_rps: 3 repetitions, positive;
 *   6. every latency sample count matches its array length exactly — the
 *      percentiles are computed from REAL samples, never invented;
 *   7. non-vacuity: read p50 for every brick is > 0.1ms (a zero-ish number
 *      is a broken measurement, never a real one through an HTTP edge);
 *   8. meta honesty: the report carries measured_at, edge base, actor class
 *      (real ephemeral user session through the edge), and the pin-instance
 *      ids of the measured containers — the measurement is reconstructable.
 *
 * RED state: the report does not exist yet — the harness is the wave's
 * implementation. This spec NEVER measures: it validates the report.
 *
 * Run — inside the governed specbox, same geometry as the pilot specs:
 *   MSYS_NO_PATHCONV=1 docker run --rm --network primebrick-infra-net \
 *     -v /var/run/docker.sock:/var/run/docker.sock \
 *     -v /mnt/host/d/git/primebrick:/mnt/host/d/git/primebrick \
 *     -w /mnt/host/d/git/primebrick/_lanes/rs/primebrick-us-v3 \
 *     primebrick-us-specbox:dev \
 *     bun scripts/rs-perf-baseline.spec.mjs
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const REPORT = "scripts/out/rs-perf-report.json";

let pass = 0, fail = 0;
const failures = [];
async function check(label, fn) {
  try {
    await fn();
    pass++;
    console.log(`  PASS ${label}`);
  } catch (err) {
    fail++;
    failures.push(label);
    console.log(`  FAIL ${label}: ${String(err.message ?? err).slice(0, 220)}`);
  }
}

let report = null;
await check("the performance report exists and parses", async () => {
  assert.ok(existsSync(REPORT), `report missing at ${REPORT} — the measurement harness has never run`);
  report = JSON.parse(readFileSync(REPORT, "utf8"));
  assert.ok(typeof report === "object" && report !== null, "report is not an object");
});

if (report) {
  const BRICKS = ["rs_boilerplate", "py_boilerplate", "ts_comparator"];
  await check("all three bricks present with declared language", async () => {
    for (const b of BRICKS) {
      assert.ok(report.bricks?.[b], `brick ${b} missing`);
      assert.ok(typeof report.bricks[b].lang === "string" && report.bricks[b].lang.length > 0, `${b} lang undeclared`);
      assert.ok(typeof report.bricks[b].pin_instance === "string" && report.bricks[b].pin_instance.length >= 6, `${b} pin instance missing — measurement not traceable to a container`);
    }
    assert.equal(report.bricks.rs_boilerplate.lang, "rust");
    assert.equal(report.bricks.py_boilerplate.lang, "python");
    assert.equal(report.bricks.ts_comparator.lang, "typescript");
  });

  await check("boot/rss: 3 repetitions each, positive finite, per brick", async () => {
    for (const b of BRICKS) {
      for (const key of ["boot_ms", "rss_idle_mb", "rss_peak_mb"]) {
        const arr = report.bricks[b][key];
        assert.ok(Array.isArray(arr) && arr.length === 3, `${b}.${key}: expected 3 repetitions, got ${arr?.length}`);
        for (const v of arr) assert.ok(Number.isFinite(v) && v > 0, `${b}.${key}: non-positive or non-numeric sample ${v}`);
      }
    }
  });

  await check("latency: exact sample counts, ordered percentiles, positive — per operation class", async () => {
    const EXPECT = { create: 200, read: 1000, update: 200 };
    for (const b of BRICKS) {
      for (const [op, count] of Object.entries(EXPECT)) {
        const slot = report.bricks[b].latency?.[op];
        assert.ok(slot, `${b}.latency.${op} missing`);
        assert.equal(slot.samples, count, `${b}.${op}: expected ${count} samples, declared ${slot.samples}`);
        assert.ok(Array.isArray(slot.samples_ms) && slot.samples_ms.length === count, `${b}.${op}: samples_ms length ${slot.samples_ms?.length} != ${count} — percentiles must come from real samples`);
        for (const v of slot.samples_ms) assert.ok(Number.isFinite(v) && v > 0, `${b}.${op}: non-positive sample ${v}`);
        assert.ok(slot.p50 <= slot.p95 && slot.p95 <= slot.p99, `${b}.${op}: percentiles disordered p50=${slot.p50} p95=${slot.p95} p99=${slot.p99}`);
      }
    }
  });

  await check("non-vacuity: read p50 > 0.1ms for every brick (zero-ish = broken measurement)", async () => {
    for (const b of BRICKS) {
      assert.ok(report.bricks[b].latency.read.p50 > 0.1, `${b} read p50 ${report.bricks[b].latency.read.p50} — implausible through a real HTTP edge`);
    }
  });

  await check("throughput: 3 repetitions positive per brick", async () => {
    for (const b of BRICKS) {
      const arr = report.bricks[b].throughput_rps;
      assert.ok(Array.isArray(arr) && arr.length === 3, `${b}.throughput_rps: expected 3 repetitions`);
      for (const v of arr) assert.ok(Number.isFinite(v) && v > 0, `${b}.throughput_rps non-positive sample`);
    }
  });

  await check("meta honesty: measured_at, edge, actor class, all reconstructable", async () => {
    assert.ok(typeof report.measured_at === "string" && report.measured_at.length >= 10, "measured_at missing");
    assert.ok(typeof report.edge === "string" && report.edge.startsWith("http"), "edge base missing");
    assert.ok(report.actor_class === "ephemeral-user-session", `actor_class ${report.actor_class} — the measurement must go through a real user session, never a synthetic shortcut`);
    assert.equal(typeof report.ts_comparator_declared_shape, "string", "the TS comparator entity-shape difference must be declared honestly");
  });
}

console.log(`\nrs-perf-baseline spec: PASS ${pass} FAIL ${fail}`);
if (fail > 0) {
  console.log("failures:", failures.join(" | "));
  process.exit(1);
}
