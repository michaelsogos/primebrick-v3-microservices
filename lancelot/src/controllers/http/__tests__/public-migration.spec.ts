/**
 * S2 migration contract — BE adapter + cheap-reads migration onto the SDK
 * route factory (security-auth-bruteforce-hardening, slice S2).
 *
 * LIVE-STACK spec: hits the real BE dev server on :3001, same pattern as
 * modules/auth/__tests__/boundary-integration.test.ts — when the server is
 * unreachable every test skips cleanly (early return). RED is therefore
 * BEHAVIORAL, never import-level: pre-migration the flood/edge/static
 * contracts fail against the running legacy stack.
 *
 * THE 7 CONTRACTS (plan § TURN 3 OUTPUT, contract 7 amended 2026-12-08):
 *  1. behavior-preserving — golden comparison of status+body for
 *     password-policy, translations/public/:lang (+designed etag contract),
 *     auth/config, openapi.json, well-known ×2, invalid-language 400.
 *  2. health exempt — flood beyond any threshold → never 429.
 *  3. contrast — same flood on openapi.json (auth-public) → 429s after the
 *     ip_points budget, RFC7807 internal_code rate_limited, byte-identical
 *     bodies (no oracle).
 *  4. aggregated.json flood → 429 protection active on the cost-amplifying read.
 *  5. no-shadowing — legacy registrations of migrated paths deleted same PR
 *     (static source assertions + contract-1 identity as the runtime proof).
 *  6. adapter discipline — factory routes work with a cookie header present
 *     and do not depend on upstream cookie/body parsers (GET surface).
 *  7. edges — nonexistent path → identical 404 HTML fall-through;
 *     wrong method on migrated path → 405 METHOD_NOT_ALLOWED RFC7807
 *     (amended: factory semantics ratified by user 2026-12-08, replacing the
 *     accidental Express 404-HTML).
 *
 * GOLDEN BASELINE — captured INSIDE this spec (never a throwaway probe):
 *   CAPTURE_BASELINE=1 pnpm exec vitest run src/controllers/http/__tests__/public-migration.spec.ts
 * captures the pre-migration live responses into ./fixtures/public-migration-baseline.json.
 * Capture MUST run before the migration lands; normal mode compares against it.
 *
 * Rate-limit key hygiene: flood tests delete the primebrick:security_rate_limit:*
 * keys they exercise (dev redis, ephemeral counters) so runs are deterministic.
 */

import { extJsonParse, extJsonStringify } from "@primebrick/sdk";
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { acquireLiveStackLock, releaseLiveStackLock } from "./live-stack-lock.js";

const BASE_URL = "http://localhost:3001";
const CAPTURE = process.env.CAPTURE_BASELINE === "1";
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, "../../../..");
const FIXTURE_PATH = join(HERE, "fixtures", "public-migration-baseline.json");

/** Golden endpoints — order fixed for diff readability. */
const GOLDEN_GETS = [
  "/api/v1/system/password-policy",
  "/api/v1/auth/config",
  "/api/v1/openapi.json",
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-protected-resource/mcp",
  "/api/v1/system/translations/public/en-GB",
] as const;

const INVALID_LANG_PATH = "/api/v1/system/translations/public/xx-XX";

interface GoldenEntry {
  status: number;
  body: string;
  headers: Record<string, string>;
}
interface GoldenFixture {
  captured_at: string;
  endpoints: Record<string, GoldenEntry>;
}

let serverReachable = false;
let lockOwner: string | null = null;
let redisClient: { scanIterator: (o: object) => AsyncIterable<unknown>; del: (k: string[]) => Promise<unknown>; sendCommand: (args: string[]) => Promise<unknown> } | null = null;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

beforeAll(async () => {
  try {
    const res = await fetch(`${BASE_URL}/api/v1/health`, { signal: AbortSignal.timeout(3000) });
    serverReachable = res.status === 200 || res.status === 503;
  } catch {
    serverReachable = false;
  }
  if (!serverReachable) return;
  try {
    const r = await pool.query(`SELECT value FROM system.config_entries WHERE key = 'redis_url'`);
    const url = r.rows[0]?.value;
    if (url) {
      const { createRedisClient } = await import("@primebrick/sdk");
      redisClient = (await createRedisClient(String(url))) as never;
    }
  } catch {
    redisClient = null;
  }
  if (serverReachable) lockOwner = await acquireLiveStackLock(redisClient);
}, 120_000);

afterAll(async () => {
  await releaseLiveStackLock(redisClient, lockOwner);
  try {
    if (redisClient) {
      const { closeRedisClient } = await import("@primebrick/sdk");
      await closeRedisClient();
    }
  } catch {
    /* best effort */
  }
  await pool.end().catch(() => {});
});

async function getLive(
  path: string,
  init?: RequestInit,
): Promise<{ status: number; body: string; headers: Record<string, string> }> {
  const res = await fetch(`${BASE_URL}${path}`, { signal: AbortSignal.timeout(15_000), ...init });
  const body = await res.text();
  const headers: Record<string, string> = {};
  for (const k of ["etag", "x-pb-cached", "cache-control", "content-type"]) {
    const v = res.headers.get(k);
    if (v) headers[k] = v;
  }
  return { status: res.status, body, headers };
}

/** Delete every dev rate-limit counter — ephemeral security counters, test hygiene only. */
async function cleanRateLimitKeys(): Promise<void> {
  if (!redisClient) return;
  const keys: string[] = [];
  for await (const key of redisClient.scanIterator({ MATCH: "primebrick:security_rate_limit:*", COUNT: 200 })) {
    keys.push(String(key));
  }
  if (keys.length > 0) await redisClient.del(keys);
}


// Golden recordings are comparison data, not wire data: ext-json revives
// integer tokens as bigint, while the live probes read fetch's number-typed
// statuses. Normalize the recording back to numbers at load — exact for the
// small integers (HTTP statuses) a recording can carry.
function recordingNumbers(v: unknown): unknown {
  if (typeof v === "bigint") return Number(v);
  if (Array.isArray(v)) return v.map(recordingNumbers);
  if (v !== null && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v)) out[k] = recordingNumbers((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

function loadFixture(): GoldenFixture {
  return recordingNumbers(extJsonParse(readFileSync(FIXTURE_PATH, "utf-8"))) as GoldenFixture;
}

// ─── CAPTURE MODE — writes the golden fixture from the pre-migration stack ──

describe.skipIf(!CAPTURE)("capture mode — golden baseline", () => {
  it("captures pre-migration responses into the committed fixture", async () => {
    if (!serverReachable) throw new Error("capture requires the live pre-migration dev server on :3001");
    const endpoints: Record<string, GoldenEntry> = {};
    for (const path of GOLDEN_GETS) {
      endpoints[`GET ${path}`] = await getLive(path);
    }
    endpoints[`GET ${INVALID_LANG_PATH}`] = await getLive(INVALID_LANG_PATH);
    const fixture: GoldenFixture = { captured_at: new Date().toISOString(), endpoints };
    mkdirSync(dirname(FIXTURE_PATH), { recursive: true });
    writeFileSync(FIXTURE_PATH, extJsonStringify(fixture, 2));
    console.log(`captured ${Object.keys(endpoints).length} endpoints → ${FIXTURE_PATH}`);
    expect(existsSync(FIXTURE_PATH)).toBe(true);
  }, 60_000);
});

// ─── Contract 1 — behavior-preserving golden comparison ─────────────────────

describe.skipIf(CAPTURE)("contract 1 — behavior-preserving golden comparison", () => {
  it("fixture exists (capture ran pre-migration)", () => {
    expect(existsSync(FIXTURE_PATH)).toBe(true);
  });

  for (const path of GOLDEN_GETS) {
    it(`GET ${path} — status and body byte-identical to baseline`, async () => {
      if (!serverReachable) return;
      const golden = loadFixture().endpoints[`GET ${path}`];
      const live = await getLive(path);
      expect(live.status).toBe(golden.status);
      expect(live.body).toBe(golden.body);
    });
  }

  it("translations/public — designed cache contract preserved (etag, x-pb-cached, cache-control)", async () => {
    if (!serverReachable) return;
    const golden = loadFixture().endpoints["GET /api/v1/system/translations/public/en-GB"];
    const live = await getLive("/api/v1/system/translations/public/en-GB");
    expect(live.headers["etag"]).toBe(golden.headers["etag"]);
    expect(live.headers["x-pb-cached"]).toBe(golden.headers["x-pb-cached"]);
    expect(live.headers["cache-control"]).toBe(golden.headers["cache-control"]);
  });

  it("translations/public — If-None-Match re-poll returns 304 with empty body", async () => {
    if (!serverReachable) return;
    const golden = loadFixture().endpoints["GET /api/v1/system/translations/public/en-GB"];
    const etag = golden.headers["etag"];
    expect(etag).toBeTruthy();
    const res = await fetch(`${BASE_URL}/api/v1/system/translations/public/en-GB`, {
      headers: { "if-none-match": etag },
      signal: AbortSignal.timeout(10_000),
    });
    expect(res.status).toBe(304);
    expect(await res.text()).toBe("");
  });

  it("invalid language — 400 validation body byte-identical to baseline", async () => {
    if (!serverReachable) return;
    const golden = loadFixture().endpoints[`GET ${INVALID_LANG_PATH}`];
    const live = await getLive(INVALID_LANG_PATH);
    expect(live.status).toBe(400);
    expect(live.body).toBe(golden.body);
  });
});

// ─── Contract 2 — health is exempt: flood never produces 429 ────────────────

describe.skipIf(CAPTURE)("contract 2 — health exempt under flood", () => {
  it("55 concurrent /api/v1/health beyond the ip budget → zero 429s", async () => {
    if (!serverReachable) return;
    await cleanRateLimitKeys();
    const results = await Promise.all(
      Array.from({ length: 55 }, () =>
        fetch(`${BASE_URL}/api/v1/health`, { signal: AbortSignal.timeout(30_000) })
          .then((r) => r.status)
          .catch(() => 0),
      ),
    );
    expect(results.filter((s) => s === 429)).toHaveLength(0);
    expect(results.filter((s) => s === 200 || s === 503).length).toBeGreaterThan(0);
  }, 90_000);
});

// ─── Contract 3 — contrast: openapi.json flood hits the limiter ─────────────

describe.skipIf(CAPTURE)("contract 3 — openapi.json flood is rate-limited", () => {
  it("55 concurrent requests exceed ip_points=50 → exactly 5 responses are 429, byte-identical no-oracle bodies", async () => {
    if (!serverReachable) return;
    await cleanRateLimitKeys();
    const results = await Promise.all(
      Array.from({ length: 55 }, async () => {
        const res = await fetch(`${BASE_URL}/api/v1/openapi.json`, { signal: AbortSignal.timeout(30_000) });
        return { status: res.status, body: await res.text(), retryAfter: res.headers.get("retry-after") };
      }),
    );
    const rejected = results.filter((r) => r.status === 429);
    const passed = results.filter((r) => r.status === 200);
    expect(rejected).toHaveLength(5);
    expect(passed).toHaveLength(50);
    for (const r of rejected) {
      expect(r.retryAfter).toBeTruthy();
      expect(Number(r.retryAfter)).toBeGreaterThan(0);
      const problem = extJsonParse<{ status?: number; internal_code?: string }>(r.body);
      expect(problem.status).toBe(429);
      expect(problem.internal_code).toBe("rate_limited");
    }
    // no-oracle: every 429 body is byte-identical
    const bodies = new Set(rejected.map((r) => r.body));
    expect(bodies.size).toBe(1);
    await cleanRateLimitKeys();
  }, 90_000);
});

// ─── Contract 4 — aggregated.json flood is rate-limited ─────────────────────

describe.skipIf(CAPTURE)("contract 4 — aggregated.json flood is rate-limited", () => {
  it("55 concurrent requests exceed ip_points=50 → 429 protection active on the cost-amplifying read", async () => {
    if (!serverReachable) return;
    await cleanRateLimitKeys();
    const results = await Promise.all(
      Array.from({ length: 55 }, async () => {
        const res = await fetch(`${BASE_URL}/api/v1/openapi/aggregated.json`, { signal: AbortSignal.timeout(60_000) });
        return { status: res.status, body: await res.text() };
      }),
    );
    const rejected = results.filter((r) => r.status === 429);
    expect(rejected).toHaveLength(5);
    const bodies = new Set(rejected.map((r) => r.body));
    expect(bodies.size).toBe(1);
    await cleanRateLimitKeys();
  }, 120_000);
});

// ─── Contract 5 — no-shadowing: legacy registrations deleted same PR ────────

describe.skipIf(CAPTURE)("contract 5 — no-shadowing static assertions", () => {
  const read = (rel: string) => readFileSync(join(REPO_ROOT, rel), "utf-8");

  it("index.ts no longer registers the legacy health route or openapi routers", () => {
    const src = read("src/index.ts");
    expect(src.includes('app.get("/api/v1/health"')).toBe(false);
    expect(src.includes("openApiRouter()")).toBe(false);
    expect(src.includes("aggregatedOpenApiRouter()")).toBe(false);
  });

  it("legacy router files for openapi are deleted", () => {
    expect(existsSync(join(REPO_ROOT, "src/openapi/router.ts"))).toBe(false);
    expect(existsSync(join(REPO_ROOT, "src/openapi/aggregated-router.ts"))).toBe(false);
  });

  it("system.router.ts no longer registers password-policy", () => {
    const src = read("src/controllers/http/system.router.ts");
    expect(src.includes('"/api/v1/system/password-policy"')).toBe(false);
  });

  it("auth-session.router.ts no longer registers auth/config", () => {
    const src = read("src/controllers/http/auth/auth-session.router.ts");
    expect(src.includes('path: "/api/v1/auth/config"')).toBe(false);
  });

  it("translations.router.ts no longer registers the public dict route", () => {
    const src = read("src/controllers/http/translations.router.ts");
    expect(src.includes('"/api/v1/system/translations/public/:language"')).toBe(false);
  });

  it("mcp mount no longer mounts the oauth metadata router", () => {
    const src = read("src/controllers/http/mcp/index.ts");
    expect(src.includes("app.use(oauthMetadataRouter())")).toBe(false);
  });
});

// ─── Contract 6 — adapter discipline: cookie header tolerated, no parser dependency ──

describe.skipIf(CAPTURE)("contract 6 — adapter discipline", () => {
  it("GET with a cookie header returns the identical golden body (no cookieParser dependency)", async () => {
    if (!serverReachable) return;
    const golden = loadFixture().endpoints["GET /api/v1/auth/config"];
    const live = await getLive("/api/v1/auth/config", {
      headers: { cookie: "session_theme=abc123; other=xy" },
    });
    expect(live.status).toBe(golden.status);
    expect(live.body).toBe(golden.body);
  });
});

// ─── Contract 7 — edge semantics (amended 2026-12-08) ───────────────────────

describe.skipIf(CAPTURE)("contract 7 — edge semantics", () => {
  it("nonexistent path → identical Express fall-through 404 HTML", async () => {
    if (!serverReachable) return;
    const res = await fetch(`${BASE_URL}/api/v1/nonexistent-xyz-404`, { signal: AbortSignal.timeout(10_000) });
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("Cannot GET /api/v1/nonexistent-xyz-404");
  });

  it("wrong method on migrated paths → 405 METHOD_NOT_ALLOWED RFC7807 (amended contract)", async () => {
    if (!serverReachable) return;
    for (const path of ["/api/v1/auth/config", "/api/v1/system/password-policy", "/api/v1/openapi.json"]) {
      const res = await fetch(`${BASE_URL}${path}`, { method: "POST", signal: AbortSignal.timeout(10_000) });
      expect(res.status).toBe(405);
      const problem = extJsonParse<{ internal_code?: string; status?: number }>(await res.text());
      expect(problem.internal_code).toBe("METHOD_NOT_ALLOWED");
      expect(problem.status).toBe(405);
    }
  });
});
