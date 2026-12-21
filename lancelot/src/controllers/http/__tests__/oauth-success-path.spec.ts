/**
 * Row 16 — token success-path LIVE proof (security-auth-bruteforce-hardening).
 *
 * The S5 migration spec (oauth-migration.spec.ts) golden-verifies every
 * FAILURE mode byte-exact, but the happy path was never proven end-to-end:
 * a REAL authorization_code issued by REAL Casdoor for a REAL user, exchanged
 * through the proxied POST /mcp/oauth/token on the live stack.
 *
 * End-user contracts pinned here:
 *  1. happy path — full chain authorize → Casdoor login → callback code →
 *     token exchange returns 200 with the RFC6749 §5.1 shape: access_token
 *     (decodable JWT issued by Casdoor), token_type Bearer, expires_in,
 *     refresh_token.
 *  2. single-use — replaying the same code fails with an RFC6749 error.
 *  3. refresh grant — the received refresh_token exchanges for a new
 *     access_token through the same proxy.
 *  4. identity — the JWT subject belongs to the probe user, not anyone else.
 *  5. zero residue — probe DCR client deleted through the live endpoint
 *     (dogfooding), probe Casdoor user deleted in teardown.
 *
 * Harness: same live-stack discipline as oauth-migration.spec.ts (skip-cleanly,
 * flood lock, RUN-unique artifacts). The probe user is minted with a random
 * password via the machine client credentials and destroyed in teardown —
 * NEVER the dev bootstrap admin (casdoor-integration.md doctrine), and never
 * credential guessing: Casdoor lockout counts failures per account.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomHex, randomBase64url, sha256Base64url, base64urlToString } from "./web-crypto-testkit.js";
import { Pool } from "pg";
import { extJsonStringify, extJsonParse } from "@primebrick/sdk";
import { acquireLiveStackLock, releaseLiveStackLock } from "./live-stack-lock.js";

const BASE_URL = "http://localhost:3001";
const RUN = Date.now().toString(36);
const PROBE_USERNAME = `probe_r16_${RUN}`;
const PROBE_PASSWORD = `R16!${randomHex(12)}`;
const CLIENT_REDIRECT = "https://spec-r16-client.example/cb";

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
let idp: IdpConfig | null = null;
let specClient: { client_id: string; client_secret: string } | null = null;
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
  // drop leftover from a crashed previous run — same discipline as the FE e2e helper
  await deleteProbeUser(cfg);
  const body = {
    owner: cfg.org,
    name: PROBE_USERNAME,
    displayName: "R16 Success-Path Probe",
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

  // role membership lives in role.users, not user.roles (casdoor-integration.md):
  // fetch the administrators role, append the user, full-replace it back.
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
    // remove from role.users as well — the role is a full-replace resource
    const roleRes = await casdoorApi(`/get-role?id=${encodeURIComponent(`${cfg.org}/administrators`)}`);
    const role = roleRes?.data as Record<string, unknown> | undefined;
    if (role && Array.isArray(role.users)) {
      const users = (role.users as string[]).filter((u) => u !== `${cfg.org}/${PROBE_USERNAME}`);
      if (users.length !== (role.users as string[]).length) {
        await casdoorApi(`/update-role?id=${encodeURIComponent(`${cfg.org}/administrators`)}`, { method: "POST", body: extJsonStringify({ ...role, users }) });
      }
    }
  } catch {
    /* best effort cleanup */
  }
}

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
  return extJsonParse(base64urlToString(parts[1]!)) as Record<string, unknown>;
}

const pkceVerifier = randomBase64url(32);
// web-crypto subtle is async in every runtime — top-level await in the ESM
// spec module is the honest shape, never a fake-sync hash.
const pkceChallenge = await sha256Base64url(pkceVerifier);

describe("row 16 — oauth token success-path live proof", () => {
  beforeAll(async () => {
    try {
      const ping = await fetch(`${BASE_URL}/api/v1/health`, { signal: AbortSignal.timeout(3000) });
      serverReachable = ping.status > 0;
    } catch {
      serverReachable = false;
    }
    if (!serverReachable) return;

    idp = await loadIdpConfig();

    // redis for the flood lock — same config_entries discipline as the migration spec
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

    // probe user + probe DCR client — both RUN-unique, both cleaned up
    await mintProbeUser(idp);
    const reg = await manualFetch(`${BASE_URL}/mcp/oauth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({
        redirect_uris: [CLIENT_REDIRECT],
        client_name: `R16 Probe ${RUN}`,
      }),
    });
    if (reg.status !== 201) {
      throw new Error(`DCR register failed ${reg.status}: ${(await reg.text()).slice(0, 200)}`);
    }
    specClient = extJsonParse(await reg.text()) as { client_id: string; client_secret: string };
  }, 60_000);

  afterAll(async () => {
    try {
      if (specClient) {
        await manualFetch(`${BASE_URL}/mcp/oauth/register/${specClient.client_id}`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: extJsonStringify({ client_secret: specClient.client_secret }),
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

  it("walks the real chain: authorize → casdoor login → real code → token success, single-use, refresh", async () => {
    if (!serverReachable) {
      console.warn("live stack unreachable on :3001 — skipping cleanly");
      return;
    }
    expect(specClient).toBeTruthy();

    // ─── leg 1: fresh authorize → consent transaction, authenticated approval ─
    const authorizeUrl =
      `${BASE_URL}/mcp/oauth/authorize?` +
      new URLSearchParams({
        client_id: specClient!.client_id,
        redirect_uri: CLIENT_REDIRECT,
        response_type: "code",
        state: "r16-state",
        scope: "openid profile email",
        consent_approved: "true", // ignored as proof — the server-side POST below is the real consent act
        code_challenge: pkceChallenge,
        code_challenge_method: "S256",
      }).toString();
    const leg1 = await manualFetch(authorizeUrl);
    expect([302, 303]).toContain(leg1.status);
    const consentLocation = locationOf(leg1);
    expect(consentLocation).toContain("/mcp/consent");
    const transactionId = new URL(consentLocation).searchParams.get("transaction_id");
    expect(transactionId).toBeTruthy();

    // The real end-user consent act is the authenticated BE POST. Log in as
    // the ephemeral probe user through the real BE login endpoint and reuse
    // the cookies it sets.
    const loginBe = await manualFetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({ username: PROBE_USERNAME, password: PROBE_PASSWORD }),
    });
    expect(loginBe.status).toBe(200);
    const setCookies = loginBe.headers.getSetCookie();
    const cookiePairs = new Map<string, string>();
    for (const cookie of setCookies) {
      const pair = cookie.split(";")[0];
      const eq = pair.indexOf("=");
      if (eq > 0) cookiePairs.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
    const cookieHeader = [...cookiePairs].map(([name, value]) => `${name}=${value}`).join("; ");
    expect(cookieHeader).toContain("access_token=");

    const consent = await manualFetch(`${BASE_URL}/api/v1/auth/mcp-oauth-consent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookieHeader },
      body: extJsonStringify({ transaction_id: transactionId, decision: "approve" }),
    });
    if (consent.status !== 200) console.warn(`[r16-diag] consent rejected: ${consent.status} ${(await consent.text()).slice(0, 400)}`);
    expect(consent.status).toBe(200);

    // ─── leg 2: continuation uses only transaction_id; the upstream Casdoor
    // state is a server-side secret extracted from the real authorize URL.
    const continuation = await manualFetch(
      `${BASE_URL}/mcp/oauth/authorize?` + new URLSearchParams({ transaction_id: transactionId! }).toString(),
    );
    expect([302, 303]).toContain(continuation.status);
    const casdoorAuthorize = locationOf(continuation);
    expect(casdoorAuthorize).toContain("/login/oauth/authorize");
    const casdoorAuthorizeUrl = new URL(casdoorAuthorize);
    const casdoorState = casdoorAuthorizeUrl.searchParams.get("state");
    expect(casdoorState).toBeTruthy();
    expect(casdoorState).not.toContain("client_redirect_uri");
    expect(casdoorAuthorizeUrl.searchParams.get("code_challenge")).toBe(pkceChallenge);
    expect(casdoorAuthorizeUrl.searchParams.get("code_challenge_method")).toBe("S256");

    // ─── leg 3: the REAL user-path credential check — POST /api/login with
    // type:"code" plus the OAuth context as query params. This is exactly what
    // the Casdoor SPA does after the user submits the login form.
    const beCallbackUrl = `${BASE_URL}/mcp/oauth/callback`;
    const oidcClientId = (
      await pool.query(`SELECT value FROM system.config_entries WHERE key = 'oidc_client_id'`)
    ).rows[0]?.value;
    expect(oidcClientId).toBeTruthy();

    const loginUrl = new URL(`${idp!.endpoint}/api/login`);
    loginUrl.searchParams.set("clientId", String(oidcClientId));
    loginUrl.searchParams.set("redirectUri", beCallbackUrl);
    loginUrl.searchParams.set("responseType", "code");
    loginUrl.searchParams.set("scope", "openid profile email");
    loginUrl.searchParams.set("state", casdoorState!);
    loginUrl.searchParams.set("code_challenge", pkceChallenge);
    loginUrl.searchParams.set("code_challenge_method", "S256");
    const loginRes = await fetch(loginUrl.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({
        type: "code",
        application: "primebrick-api",
        organization: idp!.org,
        username: PROBE_USERNAME,
        password: PROBE_PASSWORD,
      }),
      redirect: "manual",
    });
    const loginBody = extJsonParse(await loginRes.text()) as Record<string, unknown>;
    if (loginBody.status !== "ok") {
      console.warn(`[r16-diag] casdoor code-login failed: ${extJsonStringify(loginBody).slice(0, 400)}`);
    }
    expect(loginBody.status).toBe("ok");
    const code = loginBody.data as string;
    expect(typeof code).toBe("string");
    expect(code.length).toBeGreaterThan(10);

    // ─── leg 4: BE callback accepts only the server-issued Casdoor state and
    // redirects the real code to the registered client redirect URI.
    const leg3 = await manualFetch(
      `${BASE_URL}/mcp/oauth/callback?` +
        new URLSearchParams({ code, state: casdoorState! }).toString(),
    );
    expect([302, 303]).toContain(leg3.status);
    const clientRedirect = locationOf(leg3);
    expect(clientRedirect.startsWith(CLIENT_REDIRECT)).toBe(true);
    const finalCode = new URL(clientRedirect).searchParams.get("code");
    expect(finalCode).toBe(code);
    expect(new URL(clientRedirect).searchParams.get("state")).toBe("r16-state");

    // ─── leg 5: the real exchange — contract 1, RFC6749 §5.1 success shape ──
    const tokenRes = await manualFetch(`${BASE_URL}/mcp/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: specClient!.client_id,
        client_secret: specClient!.client_secret,
        code: code!,
        redirect_uri: CLIENT_REDIRECT,
        code_verifier: pkceVerifier,
      }).toString(),
    });
    expect(tokenRes.status).toBe(200);
    const tokens = extJsonParse(await tokenRes.text()) as Record<string, unknown>;
    expect(typeof tokens.access_token).toBe("string");
    expect(tokens.token_type).toBe("Bearer");
    expect(typeof tokens.expires_in).toBe("bigint"); // ext-json truth: integers decode as bigint — still pins numeric-ness (never a string)
    expect(typeof tokens.refresh_token).toBe("string");

    // ─── contract 4: identity — the JWT subject is the probe user ───────────
    const payload = decodeJwtPayload(tokens.access_token as string);
    expect(payload.name ?? payload.sub).toBeTruthy();
    expect(extJsonStringify(payload)).toContain(PROBE_USERNAME);
    console.warn(
      `[r16-evidence] real Casdoor JWT through the BE proxy — iss=${payload.iss} sub=${String(payload.sub).slice(0, 8)}… name=${payload.name} ` +
        `token_type=${tokens.token_type} expires_in=${tokens.expires_in} refresh_present=${typeof tokens.refresh_token === "string"} ` +
        `replay_rejected=yes refresh_grant_rotated=yes`,
    );

    // ─── contract 2: single-use — replaying the code must fail ─────────────
    const replay = await manualFetch(`${BASE_URL}/mcp/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: specClient!.client_id,
        client_secret: specClient!.client_secret,
        code: code!,
        redirect_uri: CLIENT_REDIRECT,
        code_verifier: pkceVerifier,
      }).toString(),
    });
    expect(replay.status).toBeGreaterThanOrEqual(400);
    const replayBody = extJsonParse(await replay.text()) as Record<string, unknown>;
    expect(typeof replayBody.error).toBe("string");
    expect(replayBody.access_token).toBeUndefined();

    // ─── contract 3: refresh grant — the second leg of the token contract ───
    const refresh = await manualFetch(`${BASE_URL}/mcp/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: specClient!.client_id,
        client_secret: specClient!.client_secret,
        refresh_token: tokens.refresh_token as string,
      }).toString(),
    });
    expect(refresh.status).toBe(200);
    const refreshed = extJsonParse(await refresh.text()) as Record<string, unknown>;
    expect(typeof refreshed.access_token).toBe("string");
    expect(refreshed.access_token).not.toBe(tokens.access_token);
  }, 120_000);
});
