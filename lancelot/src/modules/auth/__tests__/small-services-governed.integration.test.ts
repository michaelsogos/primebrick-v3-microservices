/**
 * Governed-conversion contract for the three small dal-access services:
 * oauth-client (DCR registry), DomainApiKeyPort (api key lookup),
 * security-rate-limit-config (config rows read). Behavior-preserving
 * conversion — this spec measures the end-user truth BEFORE and AFTER:
 * same rows, same shapes, same attribution.
 *
 * Real execution: bun test, real DB — never vacuous (bootstrap failure
 * throws, no skip-path).
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { Pool } from "pg";
import { randomUUID, createHash } from "node:crypto";

const PROBE_CLIENT_ID = `probe-client-${randomUUID().slice(0, 8)}`;
const PROBE_KEY_HASH = createHash("sha256").update(`probe-${randomUUID()}`).digest("hex");
let pool: Pool;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- services resolve dynamically post-bootstrap; static types unavailable before initDal
let oauthSvc: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- same dynamic-bootstrap constraint
let apiKeyPort: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- same dynamic-bootstrap constraint
let rateLimitMod: any;

beforeAll(async () => {
  const { initDal } = await import("../../../db/dal-gateway.js");
  await initDal();
  pool = new Pool({ connectionString: process.env.DATABASE_URL });
  oauthSvc = new (await import("../../mcp/oauth/oauth-client.service.js")).OAuthClientService();
  apiKeyPort = new (await import("../sdk-auth-ports.js")).DomainApiKeyPort();
  rateLimitMod = await import("../security-rate-limit-config.js");
});

afterAll(async () => {
  await pool?.query(`DELETE FROM public.mcp_oauth_clients WHERE client_id = $1`, [PROBE_CLIENT_ID]).catch(() => {});
  await pool?.query(`DELETE FROM public.machine_profiles WHERE static_key_hash = $1`, [PROBE_KEY_HASH]).catch(() => {});
  await pool?.end();
});

describe("small-services governed conversion contract", () => {
  it("oauth client register/find/delete roundtrip — created_by = system:dcr", async () => {
    const registered = await oauthSvc.register({
      client_id: PROBE_CLIENT_ID,
      client_secret: null,
      client_name: "probe",
      redirect_uris: ["http://localhost/cb"],
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "client_secret_post",
      scope: "mcp:tools",
      client_secret_expires_at: null,
    });
    expect(registered.client_id).toBe(PROBE_CLIENT_ID);
    expect(registered.client_id_issued_at).toBeTruthy();

    const found = await oauthSvc.findByClientId(PROBE_CLIENT_ID);
    expect(found?.client_name).toBe("probe");
    expect(found?.redirect_uris).toEqual(["http://localhost/cb"]);

    const audit = await pool.query(
      `SELECT created_by FROM public.mcp_oauth_clients WHERE client_id = $1`,
      [PROBE_CLIENT_ID],
    );
    expect(audit.rows[0]?.created_by).toBe("system:dcr");

    expect(await oauthSvc.deleteByClientId(PROBE_CLIENT_ID)).toBe(true);
    expect(await oauthSvc.findByClientId(PROBE_CLIENT_ID)).toBe(null);
    expect(await oauthSvc.deleteByClientId(PROBE_CLIENT_ID)).toBe(false);
  });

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
