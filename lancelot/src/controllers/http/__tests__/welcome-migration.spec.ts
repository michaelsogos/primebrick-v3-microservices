/**
 * S4 migration contract — welcome/otp + login-alert onto the SDK factory
 * (security-auth-bruteforce-hardening, slice S4). LIVE-STACK spec on :3001,
 * same discipline as credentialed-migration.spec.ts.
 *
 * Routes under migration (5): welcome/verify, welcome/send-otp,
 * welcome/verify-otp, welcome/complete, login-alert.
 *
 * THE KILL-SHOT of the campaign: OTP is a 6-digit code — 10^6 space,
 * brute-forceable in hours without a limiter. Account bucket 5/300/900 on
 * body.token kills it at the 6th attempt.
 *
 * CONTRACTS:
 *  1. behavior-preserving — deterministic failure bodies byte-identical to the
 *     pre-migration golden (anti-enumeration contract: never email/PII).
 *  2. account bucket — 5 wrong OTP attempts on the SAME token → 6th is 429;
 *     a DIFFERENT token still reaches the handler (not 429).
 *  3. spraying — 50 distinct tokens from one IP → 51st is 429 (ip bucket).
 *  4. no-shadowing — legacy registrations deleted (static).
 *  5. malformed body → factory RFC7807 shape (deviation D1 carried from S3).
 *
 * Side-effect safety: all probes use nonexistent tokens — failures occur at
 * token lookup, BEFORE any email side effect. login-alert is HMAC-verified.
 *
 * CAPTURE_BASELINE=1 writes fixtures/welcome-migration-baseline.json.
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
const FIXTURE_PATH = join(HERE, "fixtures", "welcome-migration-baseline.json");

const RUN = Date.now().toString(36);

interface GoldenEntry {
  status: number;
  body: string;
}
interface GoldenFixture {
  captured_at: string;
  endpoints: Record<string, GoldenEntry>;
}

let serverReachable = false;
let lockOwner: string | null = null;
let redisClient: { sendCommand: (args: string[]) => Promise<unknown> } | null = null;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const GARBAGE_TOKEN = "s4spec-nonexistent-token";
const OTP = "123456";
const PASSWORD = "x".repeat(12);

function probes(): Array<{ key: string; path: string; body?: unknown }> {
  return [
    { key: "welcome_verify_garbage", path: "/api/v1/auth/welcome/verify", body: { token: GARBAGE_TOKEN } },
    { key: "welcome_send_otp_garbage", path: "/api/v1/auth/welcome/send-otp", body: { token: GARBAGE_TOKEN } },
    { key: "welcome_verify_otp_garbage", path: "/api/v1/auth/welcome/verify-otp", body: { token: GARBAGE_TOKEN, otp_code: OTP } },
    { key: "welcome_complete_garbage", path: "/api/v1/auth/welcome/complete", body: { token: GARBAGE_TOKEN, otp_code: OTP, new_password: PASSWORD } },
    { key: "login_alert_garbage", path: "/api/v1/auth/login-alert", body: { alert_type: "new_device", token: GARBAGE_TOKEN } },
  ];
}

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

async function post(path: string, body: unknown): Promise<{ status: number; body: string }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : extJsonStringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  return { status: res.status, body: await res.text() };
}

async function cleanRateLimitKeys(): Promise<void> {
  if (!redisClient) return;
  const keys = (await redisClient.sendCommand(["KEYS", "primebrick:security_rate_limit:*"])) as string[];
  for (const k of keys) await redisClient.sendCommand(["DEL", String(k)]);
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

// ─── CAPTURE MODE ────────────────────────────────────────────────────────────

describe.skipIf(!CAPTURE)("capture mode — golden baseline", () => {
  it("captures pre-migration failure-mode responses", async () => {
    if (!serverReachable) throw new Error("capture requires the live pre-migration dev server on :3001");
    const endpoints: Record<string, GoldenEntry> = {};
    for (const p of probes()) {
      const r = await post(p.path, p.body);
      endpoints[p.key] = { status: r.status, body: r.body };
    }
    mkdirSync(dirname(FIXTURE_PATH), { recursive: true });
    writeFileSync(FIXTURE_PATH, extJsonStringify({ captured_at: new Date().toISOString(), endpoints }, 2));
    console.log(`captured ${Object.keys(endpoints).length} probes → ${FIXTURE_PATH}`);
    expect(existsSync(FIXTURE_PATH)).toBe(true);
  }, 90_000);
});

// ─── Contract 1 — behavior-preserving golden comparison ─────────────────────

describe.skipIf(CAPTURE)("contract 1 — behavior-preserving golden comparison", () => {
  it("fixture exists", () => {
    expect(existsSync(FIXTURE_PATH)).toBe(true);
  });
  for (const p of probes()) {
    it(`${p.key} — status and body byte-identical to baseline`, async () => {
      if (!serverReachable) return;
      const golden = loadFixture().endpoints[p.key];
      const live = await post(p.path, p.body);
      expect(live.status).toBe(golden.status);
      expect(live.body).toBe(golden.body);
    });
  }
});

// ─── Contract 2 — account bucket: OTP brute-force kill proof ────────────────

describe.skipIf(CAPTURE)("contract 2 — account bucket OTP brute-force proof", () => {
  it("5 wrong attempts on one token → 6th is 429; a different token still reaches the handler", async () => {
    if (!serverReachable) return;
    await cleanRateLimitKeys();
    const victim = `s4spec-victim-${RUN}`;
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await post("/api/v1/auth/welcome/verify-otp", { token: victim, otp_code: OTP })).status);
    }
    // first five reach the handler and fail (never 429); the sixth never does
    expect(statuses.slice(0, 5).every((s) => s !== 429)).toBe(true);
    expect(statuses[5]).toBe(429);
    const other = await post("/api/v1/auth/welcome/verify-otp", { token: `s4spec-other-${RUN}`, otp_code: OTP });
    expect(other.status).not.toBe(429);
    await cleanRateLimitKeys();
  }, 90_000);
});

// ─── Contract 3 — spraying: ip bucket ───────────────────────────────────────

describe.skipIf(CAPTURE)("contract 3 — spraying hits the ip bucket", () => {
  it("50 distinct tokens from one IP → 51st is 429 regardless of novelty", async () => {
    if (!serverReachable) return;
    await cleanRateLimitKeys();
    const statuses: number[] = [];
    for (let i = 0; i < 51; i++) {
      statuses.push((await post("/api/v1/auth/welcome/verify", { token: `s4spec-spray-${RUN}-${i}` })).status);
    }
    expect(statuses.filter((s) => s !== 429)).toHaveLength(50);
    expect(statuses[50]).toBe(429);
    await cleanRateLimitKeys();
  }, 120_000);
});

// ─── Contract 4 — no-shadowing statics ──────────────────────────────────────

describe.skipIf(CAPTURE)("contract 4 — no-shadowing static assertions", () => {
  it("auth-invitation.router.ts no longer registers the 5 migrated public routes", () => {
    const src = readFileSync(join(REPO_ROOT, "src/controllers/http/auth/auth-invitation.router.ts"), "utf-8");
    for (const path of [
      'path: "/api/v1/auth/welcome/verify"',
      'path: "/api/v1/auth/welcome/send-otp"',
      'path: "/api/v1/auth/welcome/verify-otp"',
      'path: "/api/v1/auth/welcome/complete"',
      'path: "/api/v1/auth/login-alert"',
    ]) {
      expect(src.includes(path)).toBe(false);
    }
  });
});

// ─── Contract 5 — malformed body: factory shape (deviation D1) ───────────────

describe.skipIf(CAPTURE)("contract 5 — malformed body", () => {
  it("malformed JSON on welcome/verify → 400 in the deliberate factory RFC7807 shape", async () => {
    if (!serverReachable) return;
    const res = await fetch(`${BASE_URL}/api/v1/auth/welcome/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
      signal: AbortSignal.timeout(15_000),
    });
    expect(res.status).toBe(400);
    const body = extJsonParse(await res.text()) as Record<string, unknown>;
    expect(body.type).toBe("https://primebrick.io/errors/VALIDATION_ERROR");
    expect(body.internal_code).toBe("VALIDATION_ERROR");
    expect(body.instance).toBe("/api/v1/auth/welcome/verify");
  });
});
