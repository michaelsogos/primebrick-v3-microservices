/**
 * MCP oauth facade surface contract — ory era (iam lane,
 * iam-mcp-facade-migration M1 reshape).
 *
 * HISTORY: this file was the S5 factory-migration golden spec — byte-exact
 * casdoor-era failure photographs. That machinery died with casdoor: the
 * baselines photographed an upstream that no longer exists. What survives is
 * the DURABLE surface contract integrators rely on, re-pinned for the hydra
 * era: rate limiting, lifecycle, method discipline, discovery metadata,
 * error wire shapes.
 *
 * CONTRACTS pinned:
 *  1. token account bucket — 5 wrong-secret form posts on ONE client_id → the
 *     6th is 429; a different client_id still reaches the handler (body
 *     keying on the RFC 6749 urlencoded shape).
 *  2. register ip bucket — 51 invalid registrations from one socket → 51st 429
 *     (DCR flooding surface closed).
 *  3. authorize query keying — repeated failing authorize on one client_id →
 *     429 at the 6th.
 *  4. DELETE lifecycle — register then delete succeeds with empty body;
 *     after deletion the client is dead everywhere: hydra 404, authorize
 *     never enters the flow.
 *  5. wrong method on facade paths → 405.
 *  6. discovery metadata era-hydra — RFC 8414 AS metadata advertises the
 *     FACADE endpoints (never hydra directly — R-IAM-7: MCP clients never
 *     hit hydra), S256 PKCE methods, authorization_code+refresh_token grants;
 *     RFC 9728 protected-resource metadata for /mcp.
 *  7. error wire shape — token endpoint failures carry the RFC 6749 shape
 *     (error machine field), never a bare 500.
 *  8. the casdoor-era callback endpoint is GONE — /mcp/oauth/callback is not
 *     part of the surface anymore (the dance is server-side; nothing ever
 *     redirects back to lancelot).
 *
 * Harness: live-stack discipline (skip-cleanly, flood lock, RUN-unique
 * artifacts). Clients registered/deleted through the live facade — dogfooding,
 * never direct SQL.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { Pool } from "pg";
import { acquireLiveStackLock, releaseLiveStackLock } from "./live-stack-lock.js";
import { randomBase64url, sha256Base64url } from "./web-crypto-testkit.js";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:3001";
const HYDRA_ADMIN = process.env.SPEC_HYDRA_ADMIN ?? "http://localhost:4445";
const RUN = Date.now().toString(36);
const CLIENT_REDIRECT = `https://spec-facade-${RUN}.example/cb`;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

let serverReachable = false;
let lockOwner: string | null = null;
let redisClient: { sendCommand: (args: string[]) => Promise<unknown> } | null = null;
const registeredClients: Array<{ client_id: string; client_secret: string }> = [];

async function manualFetch(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, { ...init, redirect: "manual" });
}

async function registerClient(name: string): Promise<{ client_id: string; client_secret: string }> {
  const res = await manualFetch(`${BASE_URL}/mcp/oauth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: extJsonStringify({ redirect_uris: [CLIENT_REDIRECT], client_name: name }),
  });
  if (res.status !== 201) throw new Error(`register failed: ${res.status}`);
  const body = (await res.text().then((t) => extJsonParse(t))) as { client_id: string; client_secret: string };
  const client = { client_id: body.client_id, client_secret: body.client_secret };
  registeredClients.push(client);
  return client;
}

/**
 * Canonical anti-flood hygiene (auth-uniform-responses pattern): the platform
 * enforcement keys live under primebrick:security_rate_limit:* — the era-ory
 * facade enforces through the SDK traffic classes, so the old mcp-specific
 * bucket keys are dead. Cross-test pollution is real (measured 2026-12-30:
 * 429 on register poisoning downstream legs) — clean between tests.
 */
async function cleanSecurityRateLimitKeys(): Promise<void> {
  if (!redisClient) return;
  const keys = (await redisClient.sendCommand(["KEYS", "primebrick:security_rate_limit:*"])) as string[];
  for (const k of keys) await redisClient.sendCommand(["DEL", String(k)]).catch(() => {});
}

async function redisCleanup(keys: string[]): Promise<void> {
  if (!redisClient) return;
  for (const key of keys) {
    await redisClient.sendCommand(["DEL", key]).catch(() => {});
  }
}

beforeAll(async () => {
  try {
    const ping = await fetch(`${BASE_URL}/api/v1/health`, { signal: AbortSignal.timeout(3000) });
    serverReachable = ping.status < 500;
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
  lockOwner = await acquireLiveStackLock(redisClient);
}, 120_000);

afterAll(async () => {
  for (const client of registeredClients) {
    await manualFetch(`${BASE_URL}/mcp/oauth/register/${client.client_id}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({ client_secret: client.client_secret }),
    }).catch(() => {});
  }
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
}, 120_000);

function skipIfDown(): boolean {
  if (!serverReachable) {
    console.warn("lane lancelot unreachable — skipping cleanly");
    return true;
  }
  return false;
}

describe("MCP oauth facade surface contract — ory era", () => {
  beforeEach(async () => {
    await cleanSecurityRateLimitKeys();
  });

  it("1 — token account bucket: 5 wrong-secret posts on one client_id → 6th is 429; another client_id passes", async () => {
    if (skipIfDown()) return;
    const client = await registerClient(`Bucket A ${RUN}`);
    const post = (clientId: string) =>
      manualFetch(`${BASE_URL}/mcp/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: "spec-dead-code",
          redirect_uri: CLIENT_REDIRECT,
          client_id: clientId,
          client_secret: "wrong-secret",
        }).toString(),
      });
    // clean slate for the bucket keys of this run's clients
    await redisCleanup([`ratelimit:mcp_token_account:${client.client_id}`]);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await post(client.client_id)).status);
    }
    expect(statuses.slice(0, 5).every((s) => s !== 429)).toBe(true);
    expect(statuses[5]).toBe(429);
    // a different client_id is a different bucket — reaches the handler
    const other = await registerClient(`Bucket B ${RUN}`);
    await redisCleanup([`ratelimit:mcp_token_account:${other.client_id}`]);
    const otherRes = await post(other.client_id);
    expect(otherRes.status).not.toBe(429);
  }, 120_000);

  it("2 — register ip bucket: 51 invalid registrations → 51st is 429", async () => {
    if (skipIfDown()) return;
    await redisCleanup(["ratelimit:mcp_register_ip:unknown", "ratelimit:mcp_register_ip:127.0.0.1", "ratelimit:mcp_register_ip:::1", "ratelimit:mcp_register_ip:::ffff:127.0.0.1"]);
    const invalid = () =>
      manualFetch(`${BASE_URL}/mcp/oauth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: extJsonStringify({ redirect_uris: "not-an-array" }),
      });
    let lastStatus = 0;
    for (let i = 0; i < 51; i++) {
      lastStatus = (await invalid()).status;
    }
    expect(lastStatus).toBe(429);
    // hygiene: burn the bucket down so later runs are unaffected
    await redisCleanup(["ratelimit:mcp_register_ip:unknown", "ratelimit:mcp_register_ip:127.0.0.1", "ratelimit:mcp_register_ip:::1", "ratelimit:mcp_register_ip:::ffff:127.0.0.1"]);
  }, 180_000);

  it("3 — authorize query keying: repeated failing authorize on one client_id → 429 at the 6th", async () => {
    if (skipIfDown()) return;
    const deadClient = `mcp_dead_${RUN}`;
    await redisCleanup([`ratelimit:mcp_authorize_query:${deadClient}`]);
    const failing = () =>
      manualFetch(
        `${BASE_URL}/mcp/oauth/authorize?` +
          new URLSearchParams({
            client_id: deadClient,
            redirect_uri: "https://unregistered.example/cb",
            response_type: "code",
          }).toString(),
      );
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await failing()).status);
    }
    expect(statuses.slice(0, 5).every((s) => s !== 429)).toBe(true);
    expect(statuses[5]).toBe(429);
  }, 120_000);

  it("4 — DELETE lifecycle: register then delete succeeds empty; client dead in hydra and at authorize", async () => {
    if (skipIfDown()) return;
    const client = await registerClient(`Lifecycle ${RUN}`);
    const del = await manualFetch(`${BASE_URL}/mcp/oauth/register/${client.client_id}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({ client_secret: client.client_secret }),
    });
    expect([200, 204]).toContain(del.status);
    const delBody = await del.text();
    expect(delBody).toBe("");
    // hydra-side truth: gone (R-IAM record-of-truth doctrine)
    const hydraRes = await fetch(`${HYDRA_ADMIN}/admin/clients/${encodeURIComponent(client.client_id)}`);
    expect(hydraRes.status).toBe(404);
    // authorize with the dead client never enters the flow
    const challenge = await sha256Base64url(randomBase64url(32));
    const authz = await manualFetch(
      `${BASE_URL}/mcp/oauth/authorize?` +
        new URLSearchParams({
          client_id: client.client_id,
          redirect_uri: CLIENT_REDIRECT,
          response_type: "code",
          state: "dead-client",
          scope: "openid",
          code_challenge: challenge,
          code_challenge_method: "S256",
        }).toString(),
    );
    const loc = authz.headers.get("location") ?? "";
    expect(loc).not.toContain("/mcp/consent");
    expect(loc).not.toContain("code=");
    // remove from the cleanup list — already deleted
    registeredClients.splice(registeredClients.indexOf(client), 1);
  }, 120_000);

  it("5 — wrong method on facade paths → 405", async () => {
    if (skipIfDown()) return;
    const res = await manualFetch(`${BASE_URL}/mcp/oauth/token`, { method: "GET" });
    expect(res.status).toBe(405);
  });

  it("6 — discovery metadata advertises the facade, never hydra directly", async () => {
    if (skipIfDown()) return;
    const asMeta = await fetch(`${BASE_URL}/.well-known/oauth-authorization-server`);
    expect(asMeta.status).toBe(200);
    const meta = (await asMeta.text().then((t) => extJsonParse(t))) as Record<string, unknown>;
    // every endpoint an MCP client needs lives on the facade surface
    expect(String(meta.authorization_endpoint)).toContain("/mcp/oauth/authorize");
    expect(String(meta.token_endpoint)).toContain("/mcp/oauth/token");
    expect(String(meta.registration_endpoint)).toContain("/mcp/oauth/register");
    // never hydra directly — R-IAM-7: MCP clients never touch hydra
    for (const key of ["authorization_endpoint", "token_endpoint", "registration_endpoint"]) {
      expect(String(meta[key])).not.toContain(":4444");
      expect(String(meta[key])).not.toContain(":4445");
    }
    expect(meta.code_challenge_methods_supported).toEqual(expect.arrayContaining(["S256"]));
    expect(meta.grant_types_supported).toEqual(expect.arrayContaining(["authorization_code", "refresh_token"]));
    // RFC 9728 protected resource metadata for /mcp
    const prm = await fetch(`${BASE_URL}/.well-known/oauth-protected-resource/mcp`);
    expect(prm.status).toBe(200);
    const prmBody = (await prm.text().then((t) => extJsonParse(t))) as Record<string, unknown>;
    expect(Array.isArray(prmBody.authorization_servers)).toBe(true);
  });

  it("7 — token endpoint failures carry the RFC 6749 error shape, never a bare 500", async () => {
    if (skipIfDown()) return;
    const client = await registerClient(`ErrShape ${RUN}`);
    await redisCleanup([`ratelimit:mcp_token_account:${client.client_id}`]);
    const res = await manualFetch(`${BASE_URL}/mcp/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: "spec-dead-code",
        redirect_uri: CLIENT_REDIRECT,
        client_id: client.client_id,
        client_secret: client.client_secret,
      }).toString(),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    const body = (await res.text().then((t) => extJsonParse(t))) as Record<string, unknown>;
    expect(typeof body.error).toBe("string");
  });

  it("8 — the casdoor-era callback endpoint is gone from the surface", async () => {
    if (skipIfDown()) return;
    const res = await manualFetch(`${BASE_URL}/mcp/oauth/callback?code=x&state=y`);
    // never part of the flow anymore: 404 or 405, and NEVER a redirect
    // carrying a code anywhere (the dance is server-side)
    expect([404, 405]).toContain(res.status);
  });
});
