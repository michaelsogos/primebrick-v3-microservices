/**
 * ERR-ENVELOPE — the RFC 7807 error wire contract, end-user truth (2026-12-30).
 *
 * The defect this spec pins: errors thrown as ApiError carry EVERY RFC 7807
 * property authored for the user (human title, detail, internal_code,
 * severity) — but the SDK server's catch-all discarded them and emitted the
 * technical class name as the title ("ApiError" instead of "Verification
 * failed"). The FE shows that title to the user.
 *
 * End-user truths:
 *  1. an API error's title is the HUMAN string the author wrote — never a
 *     JavaScript class name;
 *  2. the detail is the authored explanation, internal_code the machine key,
 *     type the canonical identity, severity present;
 *  3. the truth holds on two independent error surfaces (send + verify) —
 *     this is pipeline behavior, not per-endpoint luck.
 *
 * LIVE-STACK spec on :3001 (in-container localhost IS lancelot). Probes use
 * nonexistent tokens — failures occur before any side effect, same safety
 * discipline as welcome-migration.spec.ts.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { acquireLiveStackLock, releaseLiveStackLock } from "./live-stack-lock.js";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:3001";
const GARBAGE_TOKEN = "00000000-0000-0000-0000-000000000000";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
let serverReachable = false;
let redisClient: { sendCommand: (args: string[]) => Promise<unknown> } | null = null;
let lockOwner: string | null = null;

beforeAll(async () => {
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
  lockOwner = await acquireLiveStackLock(redisClient);
  try {
    const r = await fetch(`${BASE_URL}/api/v1/health`, { signal: AbortSignal.timeout(4_000) });
    serverReachable = r.status === 200;
  } catch {
    serverReachable = false;
  }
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

async function post(path: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: extJsonStringify(body),
  });
  return { status: res.status, json: (await res.text().then((t) => extJsonParse(t))) as Record<string, unknown> };
}

describe("ERR-ENVELOPE — the RFC 7807 wire carries the error's own authored props", () => {
  it("leg 1 — verify-otp failure: the title is the human authored string, never the class name", async () => {
    expect(serverReachable, "live stack unreachable — never pass vacuously").toBe(true);
    const { status, json } = await post("/api/v1/auth/welcome/verify-otp", { token: GARBAGE_TOKEN, otp_code: "000000" });
    expect(status).toBe(422);
    expect(json.title).toBe("Verification failed");
    expect(json.title).not.toBe("ApiError");
    expect(json.detail).toBe("The verification code could not be verified");
    expect(json.internal_code).toBe("WELCOME_OTP_VERIFICATION_FAILED");
    expect(json.type).toBe("https://primebrick.io/errors/WELCOME_OTP_VERIFICATION_FAILED");
    expect(json.severity).toBeTruthy();
  });

  it("leg 2 — send-otp failure: the same truth on an independent surface (pipeline, not luck)", async () => {
    expect(serverReachable, "live stack unreachable — never pass vacuously").toBe(true);
    const { status, json } = await post("/api/v1/auth/welcome/send-otp", { token: GARBAGE_TOKEN });
    expect(status).toBe(422);
    expect(json.title).toBe("Verification failed");
    expect(json.title).not.toBe("ApiError");
    expect(json.internal_code).toBe("WELCOME_OTP_SEND_FAILED");
    expect(json.type).toBe("https://primebrick.io/errors/WELCOME_OTP_SEND_FAILED");
  });
});
