/**
 * security-detection-job — unit tests of the pure aggregation brain
 * (`aggregateFindings`). Zero I/O: grouping, window narrowing, threshold
 * boundaries, null handling, sample capping are all verified here — the
 * end-user proof on the real stack lives in the workspace spec.
 */
import { describe, it, expect } from "bun:test";
import { aggregateFindings, type FailureSignal } from "../security-detection-job.js";

const NOW = new Date("2026-12-25T20:00:00.000Z");
const TUNING = { sprayThreshold: 5, sprayWindowMin: 15, bruteThreshold: 5, bruteWindowMin: 15 };

function ev(minutesAgo: number, ip: string | null, username: string | null, n = 0): FailureSignal {
  return {
    uuid: `uuid-${ip}-${username}-${n}`,
    ip_address: ip,
    attempted_username: username,
    event_at: new Date(NOW.getTime() - minutesAgo * 60_000),
  };
}

describe("aggregateFindings — CREDENTIAL_SPRAYING", () => {
  it("fires when one ip hits exactly-threshold distinct usernames in window", () => {
    const events = [1, 2, 3, 4, 5].map((i) => ev(2, "198.51.100.77", `user${i}`, i));
    const findings = aggregateFindings(events, TUNING, NOW);
    const spray = findings.filter((f) => f.anomaly_type === "CREDENTIAL_SPRAYING");
    expect(spray).toHaveLength(1);
    expect(spray[0]!.ip).toBe("198.51.100.77");
    expect(spray[0]!.distinct_count).toBe(5);
    expect(spray[0]!.threshold).toBe(5);
    expect(spray[0]!.subject).toBeNull();
  });

  it("silent below threshold — zero noise", () => {
    const events = [1, 2, 3, 4].map((i) => ev(2, "198.51.100.77", `user${i}`, i));
    const findings = aggregateFindings(events, TUNING, NOW);
    expect(findings.filter((f) => f.anomaly_type === "CREDENTIAL_SPRAYING")).toHaveLength(0);
  });

  it("same username retried many times does NOT count as spraying", () => {
    // one ip, ONE username, 10 attempts — this is single-source bruteforce,
    // not spraying: distinct count is 1.
    const events = Array.from({ length: 10 }, (_, i) => ev(2, "198.51.100.77", "sameuser", i));
    const findings = aggregateFindings(events, TUNING, NOW);
    expect(findings.filter((f) => f.anomaly_type === "CREDENTIAL_SPRAYING")).toHaveLength(0);
  });

  it("events outside the window are dropped", () => {
    // 4 fresh + 2 stale (>15min) = only 4 in window — below threshold
    const fresh = [1, 2, 3, 4].map((i) => ev(3, "198.51.100.77", `user${i}`, i));
    const stale = [5, 6].map((i) => ev(20, "198.51.100.77", `user${i}`, i));
    const findings = aggregateFindings([...fresh, ...stale], TUNING, NOW);
    expect(findings.filter((f) => f.anomaly_type === "CREDENTIAL_SPRAYING")).toHaveLength(0);
    // but with a wider window the same events fire
    const wide = aggregateFindings([...fresh, ...stale], { ...TUNING, sprayWindowMin: 30 }, NOW);
    expect(wide.filter((f) => f.anomaly_type === "CREDENTIAL_SPRAYING")).toHaveLength(1);
  });

  it("two independent attacker ips produce two distinct findings", () => {
    const a = [1, 2, 3, 4, 5].map((i) => ev(2, "198.51.100.77", `user${i}`, i));
    const b = [1, 2, 3, 4, 5].map((i) => ev(2, "203.0.113.9", `user${i}`, i + 10));
    const findings = aggregateFindings([...a, ...b], TUNING, NOW);
    expect(findings.filter((f) => f.anomaly_type === "CREDENTIAL_SPRAYING")).toHaveLength(2);
  });

  it("null ip or null username rows never join an aggregation", () => {
    const events = [
      ...[1, 2, 3, 4, 5].map((i) => ev(2, null, `user${i}`, i)),
      ...[1, 2, 3, 4, 5].map((i) => ev(2, "198.51.100.77", null, i + 10)),
    ];
    const findings = aggregateFindings(events, TUNING, NOW);
    expect(findings).toHaveLength(0);
  });
});

describe("aggregateFindings — BRUTEFORCE_DISTRIBUTED", () => {
  it("fires when one username is hit from exactly-threshold distinct ips", () => {
    const events = [1, 2, 3, 4, 5].map((i) => ev(2, `203.0.113.${i}`, "victim", i));
    const findings = aggregateFindings(events, TUNING, NOW);
    const brute = findings.filter((f) => f.anomaly_type === "BRUTEFORCE_DISTRIBUTED");
    expect(brute).toHaveLength(1);
    expect(brute[0]!.subject).toBe("victim");
    expect(brute[0]!.ip).toBeNull();
    expect(brute[0]!.distinct_count).toBe(5);
  });

  it("silent when the same ip retries (single-source is the rate limiter's job)", () => {
    const events = Array.from({ length: 8 }, (_, i) => ev(2, "203.0.113.10", "victim", i));
    const findings = aggregateFindings(events, TUNING, NOW);
    expect(findings.filter((f) => f.anomaly_type === "BRUTEFORCE_DISTRIBUTED")).toHaveLength(0);
  });

  it("two victim accounts under distributed attack produce two findings — never collapse", () => {
    const a = [1, 2, 3, 4, 5].map((i) => ev(2, `203.0.113.${i}`, "victim-a", i));
    const b = [1, 2, 3, 4, 5].map((i) => ev(2, `198.51.100.${i}`, "victim-b", i + 10));
    const findings = aggregateFindings([...a, ...b], TUNING, NOW);
    const brute = findings.filter((f) => f.anomaly_type === "BRUTEFORCE_DISTRIBUTED");
    expect(brute).toHaveLength(2);
    expect(new Set(brute.map((f) => f.subject))).toEqual(new Set(["victim-a", "victim-b"]));
  });
});

describe("aggregateFindings — tuning and samples", () => {
  it("disabled detectors produce nothing", () => {
    const events = [1, 2, 3, 4, 5].map((i) => ev(2, "198.51.100.77", `user${i}`, i));
    expect(aggregateFindings(events, {}, NOW)).toHaveLength(0);
    expect(aggregateFindings(events, { sprayThreshold: 5 }, NOW)).toHaveLength(0); // window missing
  });

  it("sample uuids cap at 5 even for large attacks", () => {
    const events = Array.from({ length: 12 }, (_, i) => ev(2, "198.51.100.77", `user${i}`, i));
    const findings = aggregateFindings(events, TUNING, NOW);
    const spray = findings.find((f) => f.anomaly_type === "CREDENTIAL_SPRAYING");
    expect(spray).toBeDefined();
    expect(spray!.sample_event_uuids.length).toBeLessThanOrEqual(5);
    expect(spray!.distinct_count).toBe(12);
  });

  it("a mixed attack scene yields both detector types", () => {
    const sprayEvents = [1, 2, 3, 4, 5].map((i) => ev(2, "198.51.100.77", `sprayuser${i}`, i));
    const bruteEvents = [1, 2, 3, 4, 5].map((i) => ev(2, `203.0.113.${i}`, "bruteforce-victim", i + 20));
    const findings = aggregateFindings([...sprayEvents, ...bruteEvents], TUNING, NOW);
    const types = new Set(findings.map((f) => f.anomaly_type));
    expect(types.has("CREDENTIAL_SPRAYING")).toBe(true);
    expect(types.has("BRUTEFORCE_DISTRIBUTED")).toBe(true);
  });
});
