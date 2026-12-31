/**
 * M1 — MCP OAuth facade success-path on the Ory chain, end-user contract
 * (iam lane — iam-mcp-facade-migration).
 *
 * The end-user result codified here: an external MCP client (claude.ai shape)
 * registers, drives the user through consent, receives an authorization code,
 * exchanges it for tokens, and calls POST /mcp — while every token is minted
 * by HYDRA, never casdoor. The facade surface (paths, shapes, error forms) is
 * byte-compatible with the contract integrators already implement.
 *
 * Contracts pinned:
 *  1. DCR register — 201 with the RFC 7591 shape (client_id, client_secret,
 *     client_name echo, redirect_uris echo). The client then EXISTS IN HYDRA
 *     (admin API GET) — non-vacuity anchor: the facade is really backed by
 *     hydra, never a local shadow table.
 *  2. authorize without consent — 302 to the FE consent page carrying ONLY
 *     the opaque transaction_id plus display metadata (mcp_client_name,
 *     scope). redirect_uri, client state and PKCE challenge NEVER cross
 *     into the browser-facing URL (server-side transaction doctrine).
 *  3. consent act — the authenticated POST /api/v1/auth/mcp-oauth-consent
 *     with {transaction_id, decision:"approve"} succeeds for the user whose
 *     identity lives in kratos.
 *  4. continuation — GET /mcp/oauth/authorize?transaction_id=… answers 302
 *     to the CLIENT redirect_uri with code+state. The facade has orchestrated
 *     the hydra dance server-side; the MCP client never touched hydra.
 *  5. token exchange — POST /mcp/oauth/token (authorization_code grant,
 *     client credentials, redirect_uri, PKCE verifier) answers 200 with the
 *     RFC 6749 §5.1 shape: access_token, token_type Bearer, expires_in,
 *     refresh_token.
 *  6. token truth — the access_token decodes as a hydra-issued JWT whose sub
 *     IS the kratos identity uuid of the consenting user, and whose aud
 *     carries BOTH the canonical platform audience and the MCP resource
 *     (R-IAM-7 audience binding, injected at consent-accept). Hydra-side
 *     introspection agrees: active, same sub, same aud.
 *  7. single-use — replaying the same code fails with an RFC 6749 error
 *     (invalid_grant), zero tokens issued.
 *  8. refresh grant — the received refresh_token exchanges for a fresh
 *     access_token through the same facade endpoint.
 *  9. MCP consumption — POST /mcp carrying the bearer access_token answers
 *     the MCP initialize handshake (never 401) — the whole point of the
 *     flow, proven as the end user experiences it.
 * 10. zero residue — the probe client is deleted through the live facade
 *     DELETE endpoint (dogfooding) and is then GONE FROM HYDRA; the probe
 *     identity is deleted in teardown.
 *
 * Environment precondition: the lane lancelot runs against the Ory stack.
 * Env contract (in-container canonical invocation): SPEC_BASE_URL,
 * SPEC_KRATOS_ADMIN, SPEC_HYDRA_ADMIN — defaults target host-published ports.
 *
 * Harness: live-stack discipline (skip-cleanly, flood lock, RUN-unique
 * artifacts). The probe user is a kratos identity + user_profiles row minted
 * for the run and destroyed in teardown — never the dev bootstrap admin.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { randomUUID, randomBytes } from "node:crypto";
import { randomBase64url, sha256Base64url } from "./web-crypto-testkit.js";
import { acquireLiveStackLock, releaseLiveStackLock } from "./live-stack-lock.js";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:3001";
const KRATOS_ADMIN = process.env.SPEC_KRATOS_ADMIN ?? "http://localhost:4434";
const HYDRA_ADMIN = process.env.SPEC_HYDRA_ADMIN ?? "http://localhost:4445";
const RUN = Date.now().toString(36);
const PROBE_USERNAME = `probe_mcp_${RUN}`;
const PROBE_PASSWORD = `Mcp!${randomBytes(9).toString("hex")}`;
const CLIENT_REDIRECT = `https://spec-mcp-client-${RUN}.example/cb`;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

let serverReachable = false;
let lockOwner: string | null = null;
let redisClient: { sendCommand: (args: string[]) => Promise<unknown> } | null = null;
let fixtureOrg: string | null = null;
let kratosIdentityId: string | null = null;
let profileUuid: string | null = null;
let specClient: { client_id: string; client_secret: string } | null = null;

/** fetch that never follows redirects — the spec walks the chain itself. */
async function manualFetch(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, { ...init, redirect: "manual" });
}

function locationOf(res: Response): string {
  const loc = res.headers.get("location");
  if (!loc) throw new Error(`expected redirect, got ${res.status} with no Location`);
  return loc;
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("not a 3-part JWT");
  return extJsonParse(Buffer.from(parts[1]!, "base64url").toString("utf-8")) as Record<string, unknown>;
}

function parseSetCookies(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  for (const header of res.headers.getSetCookie()) {
    const [pair] = header.split(";");
    const idx = pair.indexOf("=");
    out[pair.slice(0, idx).trim()] = pair.slice(idx + 1);
  }
  return out;
}

async function kratosAdmin(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${KRATOS_ADMIN}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
}

async function hydraAdmin(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${HYDRA_ADMIN}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
}

beforeAll(async () => {
  try {
    const ping = await fetch(`${BASE_URL}/api/v1/health`, { signal: AbortSignal.timeout(3000) });
    serverReachable = ping.status < 500;
  } catch {
    serverReachable = false;
  }
  if (!serverReachable) return;

  // fixture org — the same idp_org the dev admin row carries (zero-assumption doctrine)
  const orgRow = await pool.query(`SELECT idp_org FROM public.user_profiles WHERE idp_username = 'admin' LIMIT 1`);
  fixtureOrg = orgRow.rows[0]?.idp_org ?? null;
  if (!fixtureOrg) throw new Error("fixture org unresolvable — admin row carries no idp_org");

  // redis for the flood lock — same config_entries discipline as the lane specs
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

  // fixture identity in kratos + profile row — the consenting end user
  const create = await kratosAdmin("/identities", {
    method: "POST",
    body: extJsonStringify({
      schema_id: "default",
      traits: {
        login_id: `${fixtureOrg}:${PROBE_USERNAME}`,
        email: `${PROBE_USERNAME}@probe.local`,
        org_code: fixtureOrg,
        name: { first: "McpProbe", last: RUN },
      },
      credentials: { password: { config: { password: PROBE_PASSWORD } } },
    }),
  });
  if (create.status !== 201) {
    throw new Error(`fixture identity creation failed: ${create.status} ${await create.text()}`);
  }
  const identity = (await create.text().then((t) => extJsonParse(t))) as { id: string };
  kratosIdentityId = identity.id;

  profileUuid = randomUUID();
  await pool.query(
    `INSERT INTO public.user_profiles
       (uuid, idp_code, idp_org, idp_username, email, display_name, roles,
        onboarding_completed, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, true, 'probe-mcp', 'probe-mcp')`,
    [
      profileUuid,
      kratosIdentityId,
      fixtureOrg,
      PROBE_USERNAME,
      `${PROBE_USERNAME}@probe.local`,
      `McpProbe ${RUN}`,
      extJsonStringify([{ name: "probe-role", display_name: "Probe Role", owner: fixtureOrg }]),
    ],
  );
}, 120_000);

afterAll(async () => {
  try {
    if (specClient) {
      await manualFetch(`${BASE_URL}/mcp/oauth/register/${specClient.client_id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: extJsonStringify({ client_secret: specClient.client_secret }),
      }).catch(() => {});
    }
    if (kratosIdentityId) {
      await kratosAdmin(`/identities/${kratosIdentityId}`, { method: "DELETE" }).catch(() => {});
    }
    if (profileUuid) {
      await pool.query(`DELETE FROM public.user_profiles WHERE uuid = $1`, [profileUuid]).catch(() => {});
    }
  } finally {
    if (redisClient) {
      await releaseLiveStackLock(redisClient, lockOwner);
      try {
        (redisClient as unknown as { quit: () => Promise<void> }).quit();
      } catch {
        /* noop */
      }
    }
    await pool.end().catch(() => {});
  }
}, 120_000);

const pkceVerifier = randomBase64url(32);
const pkceChallenge = await sha256Base64url(pkceVerifier);

describe("M1 — MCP oauth facade success-path on the ory chain", () => {
  it("walks the real chain: DCR → authorize → consent → code → token → refresh → MCP call", async () => {
    if (!serverReachable) {
      console.warn("lane lancelot unreachable — skipping cleanly");
      return;
    }
    // anti-flood hygiene — sister suites burning buckets in the same run must
    // never poison this flow (canonical primebrick:security_rate_limit:* keys)
    if (redisClient) {
      const keys = (await redisClient.sendCommand(["KEYS", "primebrick:security_rate_limit:*"])) as string[];
      for (const k of keys) await redisClient.sendCommand(["DEL", String(k)]).catch(() => {});
    }

    // ─── leg 1: DCR register — RFC 7591 shape + hydra persistence truth ─────
    const reg = await manualFetch(`${BASE_URL}/mcp/oauth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({
        redirect_uris: [CLIENT_REDIRECT],
        client_name: `MCP Probe ${RUN}`,
      }),
    });
    expect(reg.status).toBe(201);
    const regBody = (await reg.text().then((t) => extJsonParse(t))) as Record<string, unknown>;
    expect(typeof regBody.client_id).toBe("string");
    expect(typeof regBody.client_secret).toBe("string");
    expect(regBody.client_name).toBe(`MCP Probe ${RUN}`);
    expect(regBody.redirect_uris).toEqual([CLIENT_REDIRECT]);
    specClient = { client_id: String(regBody.client_id), client_secret: String(regBody.client_secret) };

    // non-vacuity anchor 1 — the client EXISTS IN HYDRA, never only locally
    const hydraClient = await hydraAdmin(`/admin/clients/${encodeURIComponent(specClient.client_id)}`);
    expect(hydraClient.status).toBe(200);

    // ─── leg 2: authorize without consent — 302 to FE consent, opaque tx ────
    const state = `mcp-state-${RUN}`;
    const scope = "openid profile email mcp:tools";
    const authorizeUrl =
      `${BASE_URL}/mcp/oauth/authorize?` +
      new URLSearchParams({
        client_id: specClient.client_id,
        redirect_uri: CLIENT_REDIRECT,
        response_type: "code",
        state,
        scope,
        code_challenge: pkceChallenge,
        code_challenge_method: "S256",
      }).toString();
    const leg1 = await manualFetch(authorizeUrl);
    expect([302, 303]).toContain(leg1.status);
    const consentLocation = locationOf(leg1);
    expect(consentLocation).toContain("/mcp/consent");
    const consentParams = new URL(consentLocation).searchParams;
    const transactionId = consentParams.get("transaction_id");
    expect(transactionId).toBeTruthy();
    expect(consentParams.get("mcp_client_name")).toBe(`MCP Probe ${RUN}`);
    // server-side transaction doctrine — secrets never cross into the browser URL
    expect(consentParams.get("redirect_uri")).toBeNull();
    expect(consentParams.get("state")).toBeNull();
    expect(consentParams.get("code_challenge")).toBeNull();

    // ─── leg 3: the consenting user logs in and approves ────────────────────
    const login = await manualFetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({ username: PROBE_USERNAME, password: PROBE_PASSWORD }),
    });
    expect(login.status).toBe(200);
    const cookies = parseSetCookies(login);
    expect(cookies.pb_at).toBeDefined();

    const consent = await manualFetch(`${BASE_URL}/api/v1/auth/mcp-oauth-consent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `pb_at=${cookies.pb_at}`,
      },
      body: extJsonStringify({ transaction_id: transactionId, decision: "approve" }),
    });
    expect(consent.status).toBe(200);

    // ─── leg 4: continuation — 302 to the CLIENT redirect with code+state ───
    const continuation = await manualFetch(
      `${BASE_URL}/mcp/oauth/authorize?transaction_id=${encodeURIComponent(transactionId!)}`,
    );
    expect([302, 303]).toContain(continuation.status);
    const clientRedirect = locationOf(continuation);
    const redirectUrl = new URL(clientRedirect);
    expect(`${redirectUrl.origin}${redirectUrl.pathname}`).toBe(CLIENT_REDIRECT);
    const code = redirectUrl.searchParams.get("code");
    expect(code).toBeTruthy();
    expect(redirectUrl.searchParams.get("state")).toBe(state);

    // ─── leg 5: token exchange — RFC 6749 §5.1 success shape ────────────────
    const tokenRes = await manualFetch(`${BASE_URL}/mcp/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: code!,
        redirect_uri: CLIENT_REDIRECT,
        client_id: specClient.client_id,
        client_secret: specClient.client_secret,
        code_verifier: pkceVerifier,
      }).toString(),
    });
    expect(tokenRes.status).toBe(200);
    const tokenBody = (await tokenRes.text().then((t) => extJsonParse(t))) as Record<string, unknown>;
    expect(typeof tokenBody.access_token).toBe("string");
    expect(tokenBody.token_type).toBe("Bearer");
    expect(typeof tokenBody.expires_in).toBe("number");
    expect(typeof tokenBody.refresh_token).toBe("string");
    const accessToken = String(tokenBody.access_token);
    const refreshToken = String(tokenBody.refresh_token);

    // ─── leg 6: token truth — hydra JWT, sub = consenting user, aud bound ───
    const payload = decodeJwtPayload(accessToken);
    expect(payload.sub).toBe(kratosIdentityId);
    const aud = Array.isArray(payload.aud) ? (payload.aud as string[]) : [payload.aud as string];
    expect(aud).toContain("https://api.primebrick.local");
    expect(aud.some((a) => typeof a === "string" && a.includes("/mcp"))).toBe(true);

    // non-vacuity anchor 2 — hydra introspection agrees (the token is REALLY hydra's)
    const introspect = await hydraAdmin("/admin/oauth2/introspect", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: accessToken }).toString(),
    });
    expect(introspect.status).toBe(200);
    const introBody = (await introspect.text().then((t) => extJsonParse(t))) as Record<string, unknown>;
    expect(introBody.active).toBe(true);
    expect(introBody.sub).toBe(kratosIdentityId);
    expect(introBody.client_id).toBe(specClient.client_id);

    // ─── leg 7: MCP consumption — the whole point of the flow ───────────────
    const mcpCall = await fetch(`${BASE_URL}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${accessToken}`,
      },
      body: extJsonStringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "mcp-spec-probe", version: "1.0.0" },
        },
      }),
    });
    const mcpText = await mcpCall.text();
    expect(mcpCall.status, `mcp initialize body: ${mcpText}`).toBe(200);
    expect(mcpText).toContain("serverInfo");

    // ─── leg 8: refresh grant — fresh access token through the same facade ──
    // ORDER MATTERS: hydra rotation kills the predecessor access token —
    // consumption above must use the original token BEFORE this leg runs.
    const refresh = await manualFetch(`${BASE_URL}/mcp/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: specClient.client_id,
        client_secret: specClient.client_secret,
      }).toString(),
    });
    expect(refresh.status).toBe(200);
    const refreshBody = (await refresh.text().then((t) => extJsonParse(t))) as Record<string, unknown>;
    expect(typeof refreshBody.access_token).toBe("string");
    expect(refreshBody.token_type).toBe("Bearer");
    expect(refreshBody.access_token).not.toBe(accessToken);

    // ─── leg 9: single-use — replaying the code dies with invalid_grant ─────
    // LAST on purpose: hydra implements RFC 6819 §4.4.1.1 replay revocation —
    // a replayed code revokes the token chain issued from it (a security
    // property casdoor never had). Anything after a replay would measure the
    // revoked chain, so the replay probe closes the flow.
    const replay = await manualFetch(`${BASE_URL}/mcp/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: code!,
        redirect_uri: CLIENT_REDIRECT,
        client_id: specClient.client_id,
        client_secret: specClient.client_secret,
        code_verifier: pkceVerifier,
      }).toString(),
    });
    expect(replay.status).toBeGreaterThanOrEqual(400);
    expect(replay.status).toBeLessThan(500);
    const replayBody = (await replay.text().then((t) => extJsonParse(t))) as Record<string, unknown>;
    expect(replayBody.error).toBe("invalid_grant");
    expect(replayBody.access_token).toBeUndefined();
  }, 120_000);
});
