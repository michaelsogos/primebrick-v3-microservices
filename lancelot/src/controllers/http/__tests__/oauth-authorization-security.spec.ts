/**
 * OAuth authorization security contracts — attacker-crafted shapes on the Ory
 * chain (iam lane — iam-mcp-facade-migration, M1 rewrite).
 *
 * The casdoor-era threat model died with casdoor: there is NO callback
 * endpoint anymore — the facade orchestrates the hydra dance server-side and
 * the browser only ever sees: authorize → consent page → continuation →
 * redirect to the client's own redirect_uri. This spec pins the security
 * boundary of THAT architecture: an attacker who can register public DCR
 * clients and craft requests must never turn the flow into a victim token.
 *
 * Contracts pinned:
 *  1. PKCE is mandatory on GET /mcp/oauth/authorize — no S256 challenge means
 *     a controlled 4xx, never a consent transaction.
 *  2. consent is a server-side transaction fact — a client-supplied
 *     consent_approved query flag never skips the consent step.
 *  3. redirect_uri strictness — authorize carrying a redirect_uri NOT
 *     registered for the client is rejected, never silently redirected
 *     (open-redirect resistance, hydra-native enforcement surfaced honestly).
 *  4. continuation before approval issues no code — a pending transaction
 *     never redeems, never redirects to the client with a code.
 *  5. the consent POST requires the real authenticated user — unauthenticated
 *     consent is 401/403 and never approves the transaction.
 *  6. a wrong PKCE verifier never redeems a challenge-bound code.
 *  7. cross-client redemption dies — a code minted for client A is not
 *     redeemable with client B's credentials (invalid_grant).
 *  8. transactions are single-use — after the continuation issued its code,
 *     replaying the continuation never issues a second one.
 *  9. zero residue — probe identity, profile row and DCR clients destroyed.
 *
 * Harness: live-stack discipline of oauth-success-path.spec.ts (skip-cleanly,
 * flood lock, RUN-unique artifacts). The probe user is a kratos identity +
 * user_profiles row minted for the run — never the dev bootstrap admin.
 *
 * Environment: SPEC_BASE_URL / SPEC_KRATOS_ADMIN — in-container canonical
 * invocation per the lane env contract (DECISIONS 2026-12-30).
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { Pool } from "pg";
import { randomUUID, randomBytes } from "node:crypto";
import { randomBase64url, sha256Base64url } from "./web-crypto-testkit.js";
import { acquireLiveStackLock, releaseLiveStackLock } from "./live-stack-lock.js";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:3001";
const KRATOS_ADMIN = process.env.SPEC_KRATOS_ADMIN ?? "http://localhost:4434";
const RUN = Date.now().toString(36);
const PROBE_USERNAME = `probe_mcpsec_${RUN}`;
const PROBE_PASSWORD = `McpSec!${randomBytes(9).toString("hex")}`;
const CLIENT_REDIRECT = `https://spec-mcpsec-${RUN}.example/cb`;
const ATTACKER_REDIRECT = `https://attacker-${RUN}.example/cb`;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

let serverReachable = false;
let lockOwner: string | null = null;
let redisClient: { sendCommand: (args: string[]) => Promise<unknown> } | null = null;
let fixtureOrg: string | null = null;
let kratosIdentityId: string | null = null;
let profileUuid: string | null = null;
let victimClient: { client_id: string; client_secret: string } | null = null;
let attackerClient: { client_id: string; client_secret: string } | null = null;
let userCookies: Record<string, string> = {};

async function manualFetch(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, { ...init, redirect: "manual" });
}

function locationOf(res: Response): string | null {
  return res.headers.get("location");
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

function cookieHeader(): string {
  return Object.entries(userCookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

async function kratosAdmin(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${KRATOS_ADMIN}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
}

async function registerDcrClient(name: string, redirectUri: string): Promise<{ client_id: string; client_secret: string }> {
  const reg = await manualFetch(`${BASE_URL}/mcp/oauth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: extJsonStringify({ redirect_uris: [redirectUri], client_name: name }),
  });
  if (reg.status !== 201) throw new Error(`DCR register failed ${reg.status}`);
  const body = (await reg.text().then((t) => extJsonParse(t))) as { client_id: string; client_secret: string };
  return { client_id: body.client_id, client_secret: body.client_secret };
}

function buildAuthorizeUrl(clientId: string, redirectUri: string, challenge: string, state: string, extra?: Record<string, string>): string {
  return (
    `${BASE_URL}/mcp/oauth/authorize?` +
    new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      state,
      scope: "openid profile email mcp:tools",
      code_challenge: challenge,
      code_challenge_method: "S256",
      ...extra,
    }).toString()
  );
}

/** Drive the honest flow up to the issued code — the victim experience. */
async function driveToCode(
  client: { client_id: string; client_secret: string },
  redirectUri: string,
  verifier: string,
  state: string,
): Promise<{ code: string; transactionId: string }> {
  const challenge = await sha256Base64url(verifier);
  const leg1 = await manualFetch(buildAuthorizeUrl(client.client_id, redirectUri, challenge, state));
  if (![302, 303].includes(leg1.status)) throw new Error(`authorize leg failed: ${leg1.status}`);
  const consentLocation = locationOf(leg1)!;
  const transactionId = new URL(consentLocation).searchParams.get("transaction_id");
  if (!transactionId) throw new Error("no transaction_id in consent redirect");
  const consent = await manualFetch(`${BASE_URL}/api/v1/auth/mcp-oauth-consent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookieHeader() },
    body: extJsonStringify({ transaction_id: transactionId, decision: "approve" }),
  });
  if (consent.status !== 200) throw new Error(`consent approve failed: ${consent.status}`);
  const continuation = await manualFetch(
    `${BASE_URL}/mcp/oauth/authorize?transaction_id=${encodeURIComponent(transactionId)}`,
  );
  if (![302, 303].includes(continuation.status)) throw new Error(`continuation failed: ${continuation.status}`);
  const redirectUrl = new URL(locationOf(continuation)!);
  const code = redirectUrl.searchParams.get("code");
  if (!code) throw new Error("no code in client redirect");
  return { code, transactionId };
}

async function redeemCode(
  client: { client_id: string; client_secret: string },
  code: string,
  verifier: string,
  redirectUri: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await manualFetch(`${BASE_URL}/mcp/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: client.client_id,
      client_secret: client.client_secret,
      code_verifier: verifier,
    }).toString(),
  });
  return { status: res.status, body: (await res.text().then((t) => extJsonParse(t))) as Record<string, unknown> };
}

beforeAll(async () => {
  try {
    const ping = await fetch(`${BASE_URL}/api/v1/health`, { signal: AbortSignal.timeout(3000) });
    serverReachable = ping.status < 500;
  } catch {
    serverReachable = false;
  }
  if (!serverReachable) return;

  const orgRow = await pool.query(`SELECT idp_org FROM public.user_profiles WHERE idp_username = 'admin' LIMIT 1`);
  fixtureOrg = orgRow.rows[0]?.idp_org ?? null;
  if (!fixtureOrg) throw new Error("fixture org unresolvable");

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

  const create = await kratosAdmin("/identities", {
    method: "POST",
    body: extJsonStringify({
      schema_id: "default",
      traits: {
        login_id: `${fixtureOrg}:${PROBE_USERNAME}`,
        email: `${PROBE_USERNAME}@probe.local`,
        org_code: fixtureOrg,
        name: { first: "SecProbe", last: RUN },
      },
      credentials: { password: { config: { password: PROBE_PASSWORD } } },
    }),
  });
  if (create.status !== 201) throw new Error(`fixture identity creation failed: ${create.status}`);
  kratosIdentityId = ((await create.text().then((t) => extJsonParse(t))) as { id: string }).id;

  profileUuid = randomUUID();
  await pool.query(
    `INSERT INTO public.user_profiles
       (uuid, idp_code, idp_org, idp_username, email, display_name, roles,
        onboarding_completed, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, true, 'probe-mcpsec', 'probe-mcpsec')`,
    [
      profileUuid,
      kratosIdentityId,
      fixtureOrg,
      PROBE_USERNAME,
      `${PROBE_USERNAME}@probe.local`,
      `SecProbe ${RUN}`,
      extJsonStringify([{ name: "probe-role", display_name: "Probe Role", owner: fixtureOrg }]),
    ],
  );

  // victim + attacker DCR clients — distinct registrations, distinct redirect uris
  victimClient = await registerDcrClient(`Victim ${RUN}`, CLIENT_REDIRECT);
  attackerClient = await registerDcrClient(`Attacker ${RUN}`, ATTACKER_REDIRECT);

  // the honest user session — login once, reuse across tests
  const login = await manualFetch(`${BASE_URL}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: extJsonStringify({ username: PROBE_USERNAME, password: PROBE_PASSWORD }),
  });
  if (login.status !== 200) throw new Error(`probe login failed: ${login.status}`);
  userCookies = parseSetCookies(login);
}, 120_000);

afterAll(async () => {
  try {
    for (const client of [victimClient, attackerClient]) {
      if (client) {
        await manualFetch(`${BASE_URL}/mcp/oauth/register/${client.client_id}`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: extJsonStringify({ client_secret: client.client_secret }),
        }).catch(() => {});
      }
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

function skipIfDown(): boolean {
  if (!serverReachable) {
    console.warn("lane lancelot unreachable — skipping cleanly");
    return true;
  }
  return false;
}

describe("MCP oauth authorization security — ory chain attacker shapes", () => {
  beforeEach(async () => {
    // anti-flood hygiene — attack probes in one leg must never poison the
    // next (canonical primebrick:security_rate_limit:* keys, same pattern as
    // auth-uniform-responses). The enforcement itself is verified, never
    // weakened: the bucket refills from zero for every probe.
    if (redisClient) {
      const keys = (await redisClient.sendCommand(["KEYS", "primebrick:security_rate_limit:*"])) as string[];
      for (const k of keys) await redisClient.sendCommand(["DEL", String(k)]).catch(() => {});
    }
  });
  it("1 — rejects authorize requests that omit the S256 PKCE challenge", async () => {
    if (skipIfDown()) return;
    const res = await manualFetch(
      `${BASE_URL}/mcp/oauth/authorize?` +
        new URLSearchParams({
          client_id: victimClient!.client_id,
          redirect_uri: CLIENT_REDIRECT,
          response_type: "code",
          state: `no-pkce-${RUN}`,
          scope: "openid profile email",
        }).toString(),
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    // never a consent transaction, never a client redirect
    const loc = locationOf(res) ?? "";
    expect(loc).not.toContain("/mcp/consent");
    expect(loc).not.toContain(CLIENT_REDIRECT);
  });

  it("2 — a client-supplied consent_approved flag never skips the consent step", async () => {
    if (skipIfDown()) return;
    const challenge = await sha256Base64url(randomBase64url(32));
    const res = await manualFetch(
      buildAuthorizeUrl(victimClient!.client_id, CLIENT_REDIRECT, challenge, `flag-${RUN}`, { consent_approved: "true" }),
    );
    expect([302, 303]).toContain(res.status);
    const loc = locationOf(res)!;
    // the ONLY honest continuation is the consent page — never a code-bearing client redirect
    expect(loc).toContain("/mcp/consent");
    expect(loc).not.toContain("code=");
  });

  it("3 — unregistered redirect_uri is rejected, never redirected", async () => {
    if (skipIfDown()) return;
    const challenge = await sha256Base64url(randomBase64url(32));
    const res = await manualFetch(
      // victim client, but the ATTACKER's redirect uri — never registered for it
      buildAuthorizeUrl(victimClient!.client_id, ATTACKER_REDIRECT, challenge, `redir-${RUN}`),
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    const loc = locationOf(res) ?? "";
    expect(loc).not.toContain(ATTACKER_REDIRECT);
    expect(loc).not.toContain("code=");
  });

  it("4 — continuation before approval issues no code", async () => {
    if (skipIfDown()) return;
    const challenge = await sha256Base64url(randomBase64url(32));
    const leg1 = await manualFetch(buildAuthorizeUrl(victimClient!.client_id, CLIENT_REDIRECT, challenge, `pending-${RUN}`));
    expect([302, 303]).toContain(leg1.status);
    const transactionId = new URL(locationOf(leg1)!).searchParams.get("transaction_id");
    expect(transactionId).toBeTruthy();
    // hit the continuation WITHOUT approving — the transaction is pending
    const continuation = await manualFetch(
      `${BASE_URL}/mcp/oauth/authorize?transaction_id=${encodeURIComponent(transactionId!)}`,
    );
    const loc = locationOf(continuation) ?? "";
    // honest shapes: back to consent, or a controlled 4xx — NEVER a code-bearing client redirect
    const isCodeRedirect = loc.includes(CLIENT_REDIRECT) && loc.includes("code=");
    expect(isCodeRedirect).toBe(false);
  });

  it("5 — unauthenticated consent POST is rejected and never approves", async () => {
    if (skipIfDown()) return;
    const challenge = await sha256Base64url(randomBase64url(32));
    const leg1 = await manualFetch(buildAuthorizeUrl(victimClient!.client_id, CLIENT_REDIRECT, challenge, `unauth-${RUN}`));
    const transactionId = new URL(locationOf(leg1)!).searchParams.get("transaction_id");
    expect(transactionId).toBeTruthy();
    const consent = await manualFetch(`${BASE_URL}/api/v1/auth/mcp-oauth-consent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({ transaction_id: transactionId, decision: "approve" }),
    });
    expect([401, 403]).toContain(consent.status);
    // and the transaction is still not redeemable
    const continuation = await manualFetch(
      `${BASE_URL}/mcp/oauth/authorize?transaction_id=${encodeURIComponent(transactionId!)}`,
    );
    const loc = locationOf(continuation) ?? "";
    expect(loc.includes(CLIENT_REDIRECT) && loc.includes("code=")).toBe(false);
  });

  it("6 — a wrong PKCE verifier never redeems a challenge-bound code", async () => {
    if (skipIfDown()) return;
    const verifier = randomBase64url(32);
    const { code } = await driveToCode(victimClient!, CLIENT_REDIRECT, verifier, `wrongverifier-${RUN}`);
    const redemption = await redeemCode(victimClient!, code, randomBase64url(32), CLIENT_REDIRECT);
    expect(redemption.status).toBeGreaterThanOrEqual(400);
    expect(redemption.status).toBeLessThan(500);
    expect(redemption.body.error).toBe("invalid_grant");
    expect(redemption.body.access_token).toBeUndefined();
    // hygiene: the code is still redeemable by the RIGHT verifier is hydra's
    // internal business — what matters here is the attacker never got tokens
  });

  it("7 — cross-client redemption dies with invalid_grant", async () => {
    if (skipIfDown()) return;
    const verifier = randomBase64url(32);
    const { code } = await driveToCode(victimClient!, CLIENT_REDIRECT, verifier, `crossclient-${RUN}`);
    // the attacker presents their own client credentials against the victim's code
    const redemption = await redeemCode(attackerClient!, code, verifier, CLIENT_REDIRECT);
    expect(redemption.status).toBeGreaterThanOrEqual(400);
    expect(redemption.status).toBeLessThan(500);
    expect(redemption.body.error).toBe("invalid_grant");
    expect(redemption.body.access_token).toBeUndefined();
  });

  it("8 — transactions are single-use: replaying the continuation never re-issues", async () => {
    if (skipIfDown()) return;
    const verifier = randomBase64url(32);
    const { transactionId } = await driveToCode(victimClient!, CLIENT_REDIRECT, verifier, `replay-${RUN}`);
    // the continuation already ran inside driveToCode — replay it
    const replay = await manualFetch(
      `${BASE_URL}/mcp/oauth/authorize?transaction_id=${encodeURIComponent(transactionId)}`,
    );
    const loc = locationOf(replay) ?? "";
    const isCodeRedirect = loc.includes(CLIENT_REDIRECT) && loc.includes("code=");
    expect(isCodeRedirect).toBe(false);
  });
});
