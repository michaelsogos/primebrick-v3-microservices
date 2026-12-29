/**
 * Unit tests for the continuous rate-limit measurement machinery (TASK 26) —
 * the PURE brain: sweep aggregation and verdict computation. No DB/NATS/redis
 * here — the transport is the end-user spec's territory (spec-continuous-
 * measurement.mjs), these tests pin the decision logic the spec cannot
 * reach deterministically.
 */
import { describe, it, expect } from "bun:test";
import { aggregateSweep, computeVerdict } from "../modules/security/rate-limit-measurement-job.js";
import type { MeasurementSeriesRow } from "../modules/security/rate-limit-measurements.service.js";
import { RECOMMENDATION_VERDICTS } from "../domain/entities/rate_limit_recommendation_entity.js";
import { RateLimitMeasurementsService } from "../modules/security/rate-limit-measurements.service.js";
import { RateLimitRecommendationsService } from "../modules/security/rate-limit-recommendations.service.js";
import { bedivereEntityDecls } from "../controllers/http/entities-route.js";
import { ENTITY_REGISTRY } from "../domain/entities/registry.js";

const TUNING = {
  window_hours: 24,
  margin_factor: 0.5,
  heartbeat_hours: 168,
  min_sweeps: 10,
  borderline_factor: 1.5,
};

const NOW = new Date("2026-12-29T14:00:00Z");
const WINDOW_START = new Date("2026-12-28T14:00:00Z");

function seriesRow(over: { max?: number; overKeys?: number; refs?: { ref: string; count: number }[] } = {}): MeasurementSeriesRow {
  return {
    sweep_at: NOW,
    max_count: over.max ?? 100,
    over_threshold_keys: over.overKeys ?? 0,
    near_threshold_keys: 0,
    over_threshold_refs: over.refs ?? [],
    canonical_points: 500,
  };
}

function denseSeries(n: number, row: MeasurementSeriesRow): MeasurementSeriesRow[] {
  return Array.from({ length: n }, () => row);
}

describe("rate-limit measurement — sweep aggregation", () => {
  it("empty sweep aggregates to zeros", () => {
    const a = aggregateSweep([], 500);
    expect(a.active_keys).toBe(0);
    expect(a.max_count).toBe(0);
    expect(a.over_threshold_keys).toBe(0);
    expect(a.over_threshold_refs).toEqual([]);
  });

  it("over-threshold keys surface refs capped at 5 with count facts", () => {
    const obs = Array.from({ length: 8 }, (_, i) => ({
      key: `k${i}`,
      user_ref: `user-${i}`,
      count: 501 + i,
    }));
    const a = aggregateSweep(obs, 500);
    expect(a.over_threshold_keys).toBe(8);
    expect(a.over_threshold_refs.length).toBe(5);
    // densest first — the cap keeps the worst offenders
    expect(a.over_threshold_refs[0].ref).toBe("user-7");
    expect(a.over_threshold_refs[0].count).toBe(508);
  });

  it("distribution buckets partition by canonical fraction", () => {
    const a = aggregateSweep(
      [
        { key: "a", user_ref: "a", count: 100 }, // le_25
        { key: "b", user_ref: "b", count: 200 }, // le_50
        { key: "c", user_ref: "c", count: 350 }, // le_80
        { key: "d", user_ref: "d", count: 450 }, // le_100 — near band
        { key: "e", user_ref: "e", count: 600 }, // over
      ],
      500,
    );
    expect(a.count_distribution.le_25pct).toBe(1);
    expect(a.count_distribution.le_50pct).toBe(1);
    expect(a.count_distribution.le_80pct).toBe(1);
    expect(a.count_distribution.le_100pct).toBe(1);
    expect(a.count_distribution.over).toBe(1);
    expect(a.near_threshold_keys).toBe(1); // 450/500 = 0.9 — the 80-100% band
    expect(a.max_count).toBe(600);
  });
});

describe("rate-limit measurement — verdict computation", () => {
  it("thin series is insufficient_evidence, never a calibration claim", () => {
    const v = computeVerdict(denseSeries(3, seriesRow()), 500, 300, TUNING, NOW, WINDOW_START);
    expect(v.verdict).toBe("insufficient_evidence");
    expect(v.recommendation_text.length).toBeGreaterThan(20);
  });

  it("zero consumption in a dense series is insufficient_evidence — nothing to validate", () => {
    const v = computeVerdict(denseSeries(50, seriesRow({ max: 0 })), 500, 300, TUNING, NOW, WINDOW_START);
    expect(v.verdict).toBe("insufficient_evidence");
  });

  it("borderline over-threshold consumption yields too_tight with drill-down evidence", () => {
    const rows = denseSeries(50, seriesRow({ max: 555, overKeys: 1, refs: [{ ref: "actor-uuid", count: 555 }] }));
    const v = computeVerdict(rows, 500, 300, TUNING, NOW, WINDOW_START);
    expect(v.verdict).toBe("too_tight");
    expect(v.evidence.over_threshold_borderline_crosses).toBe(50);
    expect(v.evidence.over_threshold_distinct_refs).toBe(1);
    expect(v.recommendation_text).toContain("TROPPO STRETTE");
  });

  it("positive capture escapes the density guard — a thin series with borderline over-threshold is still too_tight", () => {
    // the end-user truth: real over-threshold traffic surfaces within minutes,
    // never after the full absence-claim maturation. Series ≥ 2 though — a
    // literally-first sweep is never a verdict.
    const rows = denseSeries(3, seriesRow({ max: 555, overKeys: 1, refs: [{ ref: "actor-uuid", count: 555 }] }));
    expect(computeVerdict(rows, 500, 300, TUNING, NOW, WINDOW_START).verdict).toBe("too_tight");
    const single = denseSeries(1, seriesRow({ max: 555, overKeys: 1, refs: [{ ref: "actor-uuid", count: 555 }] }));
    expect(computeVerdict(single, 500, 300, TUNING, NOW, WINDOW_START).verdict).toBe("insufficient_evidence");
  });

  it("consumption far beyond the borderline band is bot-consistent — never drives too_tight", () => {
    const rows = denseSeries(50, seriesRow({ max: 5000, overKeys: 1, refs: [{ ref: "bot", count: 5000 }] }));
    const v = computeVerdict(rows, 500, 300, TUNING, NOW, WINDOW_START);
    expect(v.verdict).not.toBe("too_tight");
    expect(v.evidence.over_threshold_beyond_borderline).toBe(50);
  });

  it("peak far below the margin yields too_loose with a suggestion", () => {
    const v = computeVerdict(denseSeries(50, seriesRow({ max: 100 })), 500, 300, TUNING, NOW, WINDOW_START);
    expect(v.verdict).toBe("too_loose");
    expect(typeof v.evidence.suggestion_points).toBe("number");
    expect(v.recommendation_text).toContain("TROPPO LASCHE");
  });

  it("healthy traffic near the wall yields validated", () => {
    const v = computeVerdict(denseSeries(50, seriesRow({ max: 400 })), 500, 300, TUNING, NOW, WINDOW_START);
    expect(v.verdict).toBe("validated");
  });

  it("verdict vocabulary stays closed", () => {
    for (const verdict of RECOMMENDATION_VERDICTS) {
      expect(["validated", "too_tight", "too_loose", "insufficient_evidence"]).toContain(verdict);
    }
  });
});

describe("rate-limit measurement — wiring", () => {
  it("services construct I/O-free and decls expose the read-only entities", () => {
    expect(() => new RateLimitMeasurementsService()).not.toThrow();
    expect(() => new RateLimitRecommendationsService()).not.toThrow();
    for (const name of ["rate_limit_measurement", "rate_limit_recommendation"]) {
      const decl = bedivereEntityDecls.find((d) => d.entityName === name);
      expect(decl).toBeDefined();
      // read-only by construction — no write grant exists on the exposure
      expect((decl?.permissions as Record<string, unknown>).create).toBeUndefined();
      expect((decl?.permissions as Record<string, unknown>).update).toBeUndefined();
      expect((decl?.permissions as Record<string, unknown>).delete).toBeUndefined();
    }
  });

  it("entity registry carries the measurement entities for the patch tooling", () => {
    const names = ENTITY_REGISTRY.map((e) => e.name);
    expect(names).toContain("RateLimitMeasurementEntity");
    expect(names).toContain("RateLimitRecommendationEntity");
  });
});
