/**
 * service_registry version-conflict extinction — live DB integration spec (R.51).
 *
 * End-user result under test: lancelot absorbs the registration-vs-heartbeat
 * write race on the same service_registry row — zero optimistic-concurrency
 * errors (ERR01) surface, and both writer projections converge on the row.
 *
 * Race anatomy being measured: post-R.48 every brick fires service.register
 * AND service.heartbeat in the same 30s tick, so both frames arrive at
 * lancelot nearly simultaneously. Both write paths are read-then-write
 * (findByCode → update with the read version), so the loser fails with
 * ERR01 whenever the reads interleave before the first write commits.
 * This spec reproduces exactly that: pairs of concurrent updateByCode
 * calls on the same row — a fat projection racing a thin one — and counts
 * the failures.
 *
 * Isolation contract: the probe row `spec-vconf-<run>` is a scaler row with
 * a per-run unique code on a `.invalid` base_url — no real brick can ever
 * claim it. The row is hard-deleted in afterAll. The test window is seconds,
 * far under the 90s stale threshold, so the live stale-detection job never
 * touches the row mid-spec.
 *
 * This is an integration spec: it REQUIRES the live dev stack (Postgres)
 * and fails loudly without it — same class as
 * `user-locked-seeds.integration.test.ts`.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { getDal, resetDal } from "@primebrick/dal-pg";
import { ServiceRegistryService } from "../service-registry.service.js";

const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const PROBE_CODE = `spec-vconf-${RUN}`;
const PROBE_BASE_URL = "http://spec-vconf.invalid:9";
const ITERATIONS = 25;

const repo = new ServiceRegistryService();
let probeUuid: string | null = null;

interface RaceOutcome {
  err01: number;
  other: { iteration: number; message: string }[];
}

async function fireConcurrentPairs(): Promise<RaceOutcome> {
  const outcome: RaceOutcome = { err01: 0, other: [] };
  for (let i = 0; i < ITERATIONS; i++) {
    // Fat projection (mirror of the register writer: many fields, including
    // a writer-A-only marker) racing a thin projection (mirror of the
    // heartbeat writer: few fields, including a writer-B-only marker).
    // Shared fields carry identical values — same brick, same moment, as in
    // production. Disjoint markers make convergence honestly measurable.
    const fat = repo.updateByCode(PROBE_CODE, {
      capabilities: [`cap-a-${i}`],
      status: "online",
      last_health_check_at: new Date(),
    });
    const thin = repo.updateByCode(PROBE_CODE, {
      description: `desc-b-${i}`,
      service_version: "1.0.0",
      pkg_name: `primebrick-${PROBE_CODE}`,
      status: "online",
      last_health_check_at: new Date(),
    });
    const settled = await Promise.allSettled([fat, thin]);
    for (const r of settled) {
      if (r.status === "rejected") {
        const err = r.reason as { code?: string; message?: string };
        if (err?.code === "ERR01" || (err?.message ?? "").includes("does not match the current version")) {
          outcome.err01++;
        } else {
          outcome.other.push({ iteration: i, message: err?.message ?? String(r.reason) });
        }
      }
    }
  }
  return outcome;
}

describe("service_registry version-conflict extinction — live stack proof", () => {
  beforeAll(async () => {
    // DAL bootstrap mirroring the production config (src/db/dal-gateway.ts)
    // minus `assertDbEnv` — that gate is bun-coupled (`Bun.file`) and cannot
    // run under vitest/node. DATABASE_URL comes from the same .env every
    // integration spec in this repo reads. The cache decorator is omitted
    // honestly: ServiceRegistryEntity is not @Cached, so it is a pass-through
    // for this table by construction.
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL missing — live dev stack required");
    getDal({
      connectionString: url,
      schemas: ["system", "public", "custom"],
      sharedTables: ["translations"],
      max: 10,
      statementTimeoutMs: 30000,
      applicationName: "primebrick-api-spec-vconf",
    });
    await repo.insert({
      code: PROBE_CODE,
      base_url: PROBE_BASE_URL,
      part_of: "system",
      endpoints: {},
      is_behind_scaler: true,
      status: "online",
      capabilities: [],
      schemas: [],
    });
    const row = await repo.findByCode(PROBE_CODE);
    if (!row?.uuid) throw new Error("probe row insert failed — live stack required");
    probeUuid = row.uuid;
  }, 30_000);

  afterAll(async () => {
    if (probeUuid) {
      try {
        await repo.hardDeleteByUuid(probeUuid);
      } catch {
        // best-effort cleanup — a failed delete leaves a tombstone-less
        // spec row that no real service can ever collide with (.invalid).
      }
    }
    await resetDal();
  });

  it("concurrent register-vs-heartbeat write pairs produce zero ERR01 and converge", async () => {
    const outcome = await fireConcurrentPairs();

    // The race class is extinct: not a single optimistic-concurrency error
    // may surface across the whole storm.
    expect(outcome.err01).toBe(0);
    // No other failure class either — the write path is clean end to end.
    expect(outcome.other).toEqual([]);

    // Convergence: BOTH writer projections are visible on the final row —
    // the last iteration's disjoint markers prove neither writer was lost.
    const final = await repo.findByCode(PROBE_CODE);
    expect(final).not.toBeNull();
    expect(final?.capabilities).toEqual([`cap-a-${ITERATIONS - 1}`]);
    expect(final?.description).toBe(`desc-b-${ITERATIONS - 1}`);
  }, 60_000);
});
