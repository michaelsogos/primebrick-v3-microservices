/**
 * Governed-conversion contract for the small dal-access services:
 * DomainApiKeyPort (api key lookup), security-rate-limit-config (config
 * rows read). Behavior-preserving conversion — this spec measures the
 * end-user truth BEFORE and AFTER: same rows, same shapes, same
 * attribution. (The oauth-client DCR registry leg died with the
 * mcp_oauth_clients shadow table — Q1 ratified 2026-12-30: hydra is the
 * only system-of-record, the lifecycle contract lives in the facade specs.)
 *
 * Real execution: bun test, real DB — never vacuous (bootstrap failure
 * throws, no skip-path).
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { Pool } from "pg";
import { randomUUID, createHash } from "node:crypto";

const PROBE_KEY_HASH = createHash("sha256").update(`probe-${randomUUID()}`).digest("hex");
let pool: Pool;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- same dynamic-bootstrap constraint
let apiKeyPort: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- same dynamic-bootstrap constraint
let rateLimitMod: any;

beforeAll(async () => {
  const { initDal } = await import("../../../db/dal-gateway.js");
  await initDal();
  pool = new Pool({ connectionString: process.env.DATABASE_URL });
  apiKeyPort = new (await import("../sdk-auth-ports.js")).DomainApiKeyPort();
  rateLimitMod = await import("../security-rate-limit-config.js");
});

afterAll(async () => {
  await pool?.query(`DELETE FROM public.machine_profiles WHERE static_key_hash = $1`, [PROBE_KEY_HASH]).catch(() => {});
  await pool?.end();
});

describe("small-services governed conversion contract", () => {
  it("api key lookup by hash — the machine-auth row resolves", async () => {
    await pool.query(
      `INSERT INTO public.machine_profiles (uuid, static_key_hash, static_key_prefix, name, permissions, is_system, is_active, created_at, updated_at, version)
       VALUES (gen_random_uuid(), $1, 'pbk_probe', 'probe-key', '[\"probe\"]'::jsonb, false, true, now(), now(), 1)
       ON CONFLICT (static_key_hash) DO NOTHING`,
      [PROBE_KEY_HASH],
    );
    const record = await apiKeyPort.findByHash(PROBE_KEY_HASH);
    expect(record?.name).toBe("probe-key");
    expect(record?.permissions).toEqual(["probe"]);
    expect(record?.is_active).toBe(true);
    expect(await apiKeyPort.findByHash("0".repeat(64))).toBe(null);
  });

  it("rate-limit rows read — the snapshot carries the DB truth", async () => {
    await rateLimitMod.refreshSecurityRateLimitConfig();
    const shared = rateLimitMod.getSecurityRateLimitShared();
    // the seeded keys exist in config_entries — the read must surface real numbers, never undefined-everything
    expect(shared.security_rate_limit_auth_public_user_points).toEqual(expect.any(Number));
  });
});
