/**
 * OAuth authorization security contracts — attacker-crafted transaction proof
 * (security-auth-bruteforce-hardening, TIC B / DEBITO 4 widened).
 *
 * The migration specs pin byte compatibility. This spec pins the end-user
 * security boundary instead: an attacker who can register a public DCR client
 * must not be able to turn Casdoor's permissive authorization-code issuance
 * into a victim token by crafting the opaque state consumed by the BE callback.
 *
 * Contracts pinned here:
 *  1. PKCE is mandatory on GET /mcp/oauth/authorize — no code_challenge means
 *     a controlled OAuth 4xx, never entry into the Casdoor authorization flow.
 *  2. consent is a server-side transaction fact — a client-supplied
 *     consent_approved query flag never skips the consent step.
 *  3. the callback rejects a foreign/self-crafted state payload instead of
 *     redirecting a victim code to the attacker's redirect URI.
 *  4. even when the attacker chose the PKCE challenge and knows the correct
 *     verifier, a code outside a BE-initiated transaction is not redeemable
 *     through POST /mcp/oauth/token with the attacker's DCR client.
 *  5. a wrong verifier never redeems a challenge-bound code.
 *  6. a no-PKCE code is not redeemable through the MCP token endpoint, with
 *     or without a spurious verifier (PKCE downgrade resistance).
 *  7. zero residue — probe user and RUN-unique DCR clients are destroyed.
 *
 * Harness: same live-stack discipline as oauth-success-path.spec.ts. Codes are
 * minted by POST /api/login type:"code" with the probe user's known random
 * password — the exact XHR the Casdoor SPA performs after login, no browser
 * automation and no credential guessing.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomBytes, createHash } from "node:crypto";
import { Pool } from "pg";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";
import { acquireLiveStackLock, releaseLiveStackLock } from "./live-stack-lock.js";

const BASE_URL = "http://localhost:3001";
const RUN = Date.now().toString(36);
const PROBE_USERNAME = `probe_oauthsec_${RUN}`;
const PROBE_PASSWORD = `OAuthSec!${randomBytes(12).toString("hex")}`;
const ATTACKER_REDIRECT = "https://attacker-forged-state.example/cb";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

let serverReachable = false;
let lockOwner: string | null = null;
let redisClient: { sendCommand: (args: string[]) => Promise<unknown> } | null = null;

interface IdpConfig {
  endpoint: string;
  clientId: string;
  clientSecret: string;
  org: string;
}
interface DcrClient {
  client_id: string;
  client_secret: string;
}
interface TokenExchangeResult {
  status: number;
  body: Record<string, unknown>;
}

let idp: IdpConfig | null = null;
let oidcClientId: string | null = null;
let attackerClient: DcrClient | null = null;
let probeUserCreated = false;

/** machine-API call against Casdoor with the idp (built-in) client pair. */
async function casdoorApi(path: string, init?: RequestInit): Promise<Record<string, unknown> | null> {
  if (!idp) throw new Error("idp config not loaded");
  const url = new URL(`${idp.endpoint}/api${path}`);
  url.searchParams.set("clientId", idp.clientId);
  url.searchParams.set("clientSecret", idp.clientSecret);
  const res = await fetch(url.toString(), {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const text = await res.text();
  try {
    return extJsonParse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function loadIdpConfig(): Promise<IdpConfig> {
  const res = await pool.query(
    `SELECT key, value FROM system.config_entries
     WHERE key IN ('idp_endpoint', 'idp_client_id', 'idp_client_secret', 'idp_organization')`,
  );
  const map = Object.fromEntries(res.rows.map((r) => [r.key, r.value]));
  for (const k of ["idp_endpoint", "idp_client_id", "idp_client_secret", "idp_organization"]) {
    if (!map[k]) throw new Error(`missing config_entries key ${k}`);
  }
  return {
    endpoint: String(map.idp_endpoint).replace(/\/$/, ""),
    clientId: String(map.idp_client_id),
    clientSecret: String(map.idp_client_secret),
    org: String(map.idp_organization),
  };
}

async function mintProbeUser(cfg: IdpConfig): Promise<void> {
  await deleteProbeUser(cfg);
  const body = {
    owner: cfg.org,
    name: PROBE_USERNAME,
    displayName: "OAuth Security Probe",
    email: `${PROBE_USERNAME}@spec.local`,
    password: PROBE_PASSWORD,
    type: "normal-user",
    signupApplication: "primebrick-api",
    isAdmin: false,
    isForbidden: false,
    isDeleted: false,
  };
  const res = await casdoorApi("/add-user", { method: "POST", body: extJsonStringify(body) });
  if (!res || (res.status !== "ok" && res.msg !== "OK")) {
    throw new Error(`add-user failed: ${extJsonStringify(res)?.slice(0, 300)}`);
  }
  probeUserCreated = true;

  const roleRes = await casdoorApi(`/get-role?id=${encodeURIComponent(`${cfg.org}/administrators`)}`);
  const role = roleRes?.data as Record<string, unknown> | undefined;
  if (!role) throw new Error("administrators role not fetchable");
  const users = Array.isArray(role.users) ? [...(role.users as string[])] : [];
  const qualified = `${cfg.org}/${PROBE_USERNAME}`;
  if (!users.includes(qualified)) users.push(qualified);
  const replace = await casdoorApi(`/update-role?id=${encodeURIComponent(`${cfg.org}/administrators`)}`, {
    method: "POST",
    body: extJsonStringify({ ...role, users }),
  });
  if (!replace || replace.status !== "ok") {
    throw new Error(`update-role failed: ${extJsonStringify(replace)?.slice(0, 300)}`);
  }
}

async function deleteProbeUser(cfg: IdpConfig): Promise<void> {
  try {
    const got = await casdoorApi(`/get-user?id=${encodeURIComponent(`${cfg.org}/${PROBE_USERNAME}`)}`);
    const user = got?.data as { id?: string } | undefined;
    if (!user?.id) return;
    await casdoorApi(`/delete-user?id=${encodeURIComponent(`${cfg.org}/${PROBE_USERNAME}`)}`, {
      method: "POST",
      body: extJsonStringify({ id: user.id, owner: cfg.org, name: PROBE_USERNAME }),
    });
    const roleRes = await casdoorApi(`/get-role?id=${encodeURIComponent(`${cfg.org}/administrators`)}`);
    const role = roleRes?.data as Record<string, unknown> | undefined;
    if (role && Array.isArray(role.users)) {
      const users = (role.users as string[]).filter((u) => u !== `${cfg.org}/${PROBE_USERNAME}`);
      if (users.length !== (role.users as string[]).length) {
        await casdoorApi(`/update-role?id=${encodeURIComponent(`${cfg.org}/administrators`)}`, {
          method: "POST",
          body: extJsonStringify({ ...role, users }),
        });
      }
    }
  } catch {
    /* best effort cleanup */
  }
}

async function manualFetch(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, { ...init, redirect: "manual" });
}

function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

function encodedState(input: { client_state: string; client_redirect_uri: string; mcp_client_id: string }): string {
  return Buffer.from(extJsonStringify(input)).toString("base64url");
}

async function registerDcrClient(redirectUri: string, label: string): Promise<DcrClient> {
  const res = await manualFetch(`${BASE_URL}/mcp/oauth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: extJsonStringify({ redirect_uris: [redirectUri], client_name: `${label} ${RUN}` }),
  });
  if (res.status !== 201) {
    throw new Error(`DCR register failed ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  return extJsonParse(await res.text()) as DcrClient;
}

async function mintCasdoorCode(input: {
  state: string;
  challenge?: string;
  challengeMethod?: string;
}): Promise<{ status: unknown; msg: unknown; code: string | null; raw: Record<string, unknown> }> {
  if (!idp || !oidcClientId) throw new Error("idp/oidc config not loaded");
  const loginUrl = new URL(`${idp.endpoint}/api/login`);
  loginUrl.searchParams.set("clientId", oidcClientId);
  loginUrl.searchParams.set("redirectUri", `${BASE_URL}/mcp/oauth/callback`);
  loginUrl.searchParams.set("responseType", "code");
  loginUrl.searchParams.set("scope", "openid profile email");
  loginUrl.searchParams.set("state", input.state);
  if (input.challenge) {
    loginUrl.searchParams.set("code_challenge", input.challenge);
    loginUrl.searchParams.set("code_challenge_method", input.challengeMethod ?? "S256");
  }
  const res = await fetch(loginUrl.toString(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: extJsonStringify({
      type: "code",
      application: "primebrick-api",
      organization: idp.org,
      username: PROBE_USERNAME,
      password: PROBE_PASSWORD,
    }),
    redirect: "manual",
  });
  const raw = extJsonParse(await res.text()) as Record<string, unknown>;
  return {
    status: raw.status,
    msg: raw.msg,
    code: typeof raw.data === "string" && raw.data.length > 10 ? raw.data : null,
    raw,
  };
}

async function exchangeAuthorizationCode(
  client: DcrClient,
  code: string,
  verifier?: string,
): Promise<TokenExchangeResult> {
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: client.client_id,
    client_secret: client.client_secret,
    code,
    redirect_uri: ATTACKER_REDIRECT,
  });
  if (verifier) form.set("code_verifier", verifier);
  const res = await manualFetch(`${BASE_URL}/mcp/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = extJsonParse(text) as Record<string, unknown>;
  } catch {
    body = { parse_error: text.slice(0, 200) };
  }
  return { status: res.status, body };
}

function expectControlled4xx(result: { status: number; body: Record<string, unknown> }): void {
  expect(result.status).toBeGreaterThanOrEqual(400);
  expect(result.status).toBeLessThan(500);
  expect(result.body.access_token).toBeUndefined();
}

describe("oauth authorization security — attacker-crafted state and PKCE", () => {
  beforeAll(async () => {
    try {
      const ping = await fetch(`${BASE_URL}/api/v1/health`, { signal: AbortSignal.timeout(3000) });
      serverReachable = ping.status > 0;
    } catch {
      serverReachable = false;
    }
    if (!serverReachable) return;

    idp = await loadIdpConfig();
    oidcClientId = String(
      (await pool.query(`SELECT value FROM system.config_entries WHERE key = 'oidc_client_id'`)).rows[0]?.value ?? "",
    );
    if (!oidcClientId) throw new Error("missing config_entries key oidc_client_id");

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

    await mintProbeUser(idp);
    attackerClient = await registerDcrClient(ATTACKER_REDIRECT, "OAuth attacker-controlled client");
  }, 60_000);

  afterAll(async () => {
    try {
      if (attackerClient) {
        await manualFetch(`${BASE_URL}/mcp/oauth/register/${attackerClient.client_id}`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: extJsonStringify({ client_secret: attackerClient.client_secret }),
        }).catch(() => {});
      }
      if (idp && probeUserCreated) await deleteProbeUser(idp);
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
  }, 60_000);

  it("rejects authorize requests that omit a transaction-bound S256 PKCE challenge", async () => {
    if (!serverReachable) {
      console.warn("live stack unreachable on :3001 — skipping cleanly");
      return;
    }
    expect(attackerClient).toBeTruthy();
    const res = await manualFetch(
      `${BASE_URL}/mcp/oauth/authorize?` +
        new URLSearchParams({
          client_id: attackerClient!.client_id,
          redirect_uri: ATTACKER_REDIRECT,
          response_type: "code",
          state: `no-pkce-${RUN}`,
          scope: "openid profile email",
          consent_approved: "true",
        }).toString(),
    );
    const location = res.headers.get("location");
    const body = await res.text();
    console.warn(
      `[oauth-security-evidence] authorize_without_pkce status=${res.status} location=${location ?? "none"} body=${body.slice(0, 180)}`,
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(location ?? "").not.toContain("/login/oauth/authorize");
  });

  it("never treats a client-supplied consent_approved flag as proof of user consent", async () => {
    if (!serverReachable) {
      console.warn("live stack unreachable on :3001 — skipping cleanly");
      return;
    }
    expect(attackerClient).toBeTruthy();
    const pkce = pkcePair();
    const res = await manualFetch(
      `${BASE_URL}/mcp/oauth/authorize?` +
        new URLSearchParams({
          client_id: attackerClient!.client_id,
          redirect_uri: ATTACKER_REDIRECT,
          response_type: "code",
          state: `consent-bypass-${RUN}`,
          scope: "openid profile email",
          consent_approved: "true",
          code_challenge: pkce.challenge,
          code_challenge_method: "S256",
        }).toString(),
    );
    const location = res.headers.get("location");
    const body = await res.text();
    console.warn(
      `[oauth-security-evidence] consent_flag_bypass status=${res.status} location=${location ?? "none"} body=${body.slice(0, 180)}`,
    );
    expect([302, 303]).toContain(res.status);
    expect(location ?? "").toContain("/mcp/consent");
    expect(location ?? "").not.toContain("/login/oauth/authorize");

    // Approval is an authenticated server-side act. The transaction id alone
    // is not a bearer capability for an anonymous caller.
    const transactionId = new URL(location!).searchParams.get("transaction_id");
    expect(transactionId).toBeTruthy();
    const anonymousConsent = await manualFetch(`${BASE_URL}/api/v1/auth/mcp-oauth-consent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({ transaction_id: transactionId, decision: "approve" }),
    });
    expect([401, 403]).toContain(anonymousConsent.status);
  });

  it("closes the attacker-crafted state chain: no attacker redirect and no victim token", async () => {
    if (!serverReachable) {
      console.warn("live stack unreachable on :3001 — skipping cleanly");
      return;
    }
    expect(attackerClient).toBeTruthy();

    const attackerPkce = pkcePair();
    const forgedState = encodedState({
      client_state: `attacker-${RUN}`,
      client_redirect_uri: ATTACKER_REDIRECT,
      mcp_client_id: attackerClient!.client_id,
    });

    const login = await mintCasdoorCode({ state: forgedState, challenge: attackerPkce.challenge });
    expect(login.status).toBe("ok");
    expect(login.code).toBeTruthy();

    const callback = await manualFetch(
      `${BASE_URL}/mcp/oauth/callback?` +
        new URLSearchParams({ code: login.code!, state: forgedState }).toString(),
    );
    const callbackLocation = callback.headers.get("location");
    const callbackBody = await callback.text();

    // The callback does not consume the code. Measure redemption independently
    // so a RED result exposes the complete exploit chain instead of stopping at
    // the first assertion.
    const token = await exchangeAuthorizationCode(attackerClient!, login.code!, attackerPkce.verifier);
    console.warn(
      `[oauth-security-evidence] attacker_chain callback_status=${callback.status} callback_location=${callbackLocation ?? "none"} ` +
        `callback_body=${callbackBody.slice(0, 120)} token_status=${token.status} access_token_present=${typeof token.body.access_token === "string"} ` +
        `token_error=${String(token.body.error ?? "none")}`,
    );

    expect(callback.status).toBeGreaterThanOrEqual(400);
    expect(callback.status).toBeLessThan(500);
    expect(callbackLocation ?? "").not.toContain("attacker-forged-state.example");
    expectControlled4xx(token);
  }, 120_000);

  it("never redeems a challenge-bound code with the wrong verifier", async () => {
    if (!serverReachable) {
      console.warn("live stack unreachable on :3001 — skipping cleanly");
      return;
    }
    expect(attackerClient).toBeTruthy();

    const correct = pkcePair();
    const wrongVerifier = randomBytes(32).toString("base64url");
    const state = encodedState({
      client_state: `wrong-verifier-${RUN}`,
      client_redirect_uri: ATTACKER_REDIRECT,
      mcp_client_id: attackerClient!.client_id,
    });
    const login = await mintCasdoorCode({ state, challenge: correct.challenge });
    expect(login.status).toBe("ok");
    expect(login.code).toBeTruthy();

    const token = await exchangeAuthorizationCode(attackerClient!, login.code!, wrongVerifier);
    console.warn(
      `[oauth-security-evidence] wrong_verifier token_status=${token.status} access_token_present=${typeof token.body.access_token === "string"} error=${String(token.body.error ?? "none")}`,
    );
    expectControlled4xx(token);
  }, 120_000);

  it("does not redeem no-PKCE authorization codes through the MCP token endpoint", async () => {
    if (!serverReachable) {
      console.warn("live stack unreachable on :3001 — skipping cleanly");
      return;
    }
    expect(attackerClient).toBeTruthy();

    const state = encodedState({
      client_state: `downgrade-${RUN}`,
      client_redirect_uri: ATTACKER_REDIRECT,
      mcp_client_id: attackerClient!.client_id,
    });
    const withoutVerifierLogin = await mintCasdoorCode({ state });
    if (!withoutVerifierLogin.code) {
      console.warn(
        `[oauth-security-evidence] no_pkce_code_not_issued casdoor_status=${String(withoutVerifierLogin.status)} msg=${String(withoutVerifierLogin.msg ?? "")}`,
      );
      return;
    }

    const noVerifierExchange = await exchangeAuthorizationCode(attackerClient!, withoutVerifierLogin.code);

    const spuriousLogin = await mintCasdoorCode({ state });
    expect(spuriousLogin.status).toBe("ok");
    expect(spuriousLogin.code).toBeTruthy();
    const spuriousVerifierExchange = await exchangeAuthorizationCode(
      attackerClient!,
      spuriousLogin.code!,
      randomBytes(32).toString("base64url"),
    );

    console.warn(
      `[oauth-security-evidence] no_pkce no_verifier_status=${noVerifierExchange.status} no_verifier_token=${typeof noVerifierExchange.body.access_token === "string"} ` +
        `spurious_verifier_status=${spuriousVerifierExchange.status} spurious_token=${typeof spuriousVerifierExchange.body.access_token === "string"} ` +
        `errors=${String(noVerifierExchange.body.error ?? "none")}/${String(spuriousVerifierExchange.body.error ?? "none")}`,
    );
    expectControlled4xx(noVerifierExchange);
    expectControlled4xx(spuriousVerifierExchange);
  }, 120_000);
});
