/**
 * login-ory-mfa-stepup.spec.ts — E2.2 result contract: MFA step-up on the ory
 * chain, lived as the end user lives it.
 *
 * The story this spec pins (the SAME story the browser lives today on the
 * casdoor engine — contract unchanged, engine swapped):
 *
 *   1. A user with TOTP enrolled logs in with the right password. The answer
 *      is NOT a session: it is `mfa_required` + a challenge token + the list
 *      of factors they can use. ZERO cookies — nothing is minted yet.
 *   2. A wrong TOTP code at /api/v1/auth/mfa/verify fails, still zero cookies.
 *   3. The right TOTP code completes the login: 200, success, the SAME user
 *      object shape the password-only login returns, pb_at/pb_rt cookies.
 *   4. Assurance truth: the minted access token carries the truth that this
 *      authentication included the second factor (amr tells [password, totp]
 *      or the acr speaks aal2) — never a token that silently hides how the
 *      user actually authenticated (measured design: hydra accept carries
 *      truthful acr/amr — login-chain.spec.mjs legs 5-6).
 *   5. The session is immediately usable: /auth/me with the minted cookie 200.
 *   6. The challenge token is single-use: replaying it after success fails.
 *
 * Fixtures: RUN-unique kratos identity with password + TOTP enrolled through
 * the proven settings-flow path (login-chain.spec.mjs:113-166) + platform
 * user_profiles row with a probe role; everything deleted in teardown;
 * admin/shared state never touched.
 *
 * Harness: same live-stack discipline as login-ory-chain.spec.ts — env
 * overrides for in-network execution. Skip-cleanly if the lane is unreachable.
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import crypto, { randomUUID } from "node:crypto";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:3001";
const KRATOS_ADMIN = process.env.SPEC_KRATOS_ADMIN ?? "http://localhost:4434";
const KRATOS_PUB = process.env.SPEC_KRATOS_PUBLIC ?? "http://localhost:4433";
const DATABASE_URL = process.env.DATABASE_URL;

const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PROBE_USERNAME = `probe_e22_${RUN}`;
const PROBE_PASSWORD = `Probe-E22-${RUN}!`;

let laneReachable = false;
let fixtureOrg: string | null = null;
let kratosIdentityId: string | null = null;
let profileUuid: string | null = null;
let totpSecret: string | null = null;

// --- RFC 6238 TOTP (copied byte-faithful from the measured probe machinery,
// login-chain.spec.mjs:55-62) ------------------------------------------------
function b32decode(s: string): Buffer {
  const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const c of s.replace(/=+$/, "").toUpperCase()) {
    const idx = a.indexOf(c);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
function totp(secret: string): string {
  const key = b32decode(secret);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30)));
  const h = crypto.createHmac("sha1", key).update(buf).digest();
  const off = h[h.length - 1]! & 0xf;
  return String(
    (((h[off]! & 0x7f) << 24) | (h[off + 1]! << 16) | (h[off + 2]! << 8) | h[off + 3]!) % 1e6,
  ).padStart(6, "0");
}

async function kratosAdmin(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${KRATOS_ADMIN}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
}

function compositeLoginId(org: string, username: string): string {
  return `${org}:${username}`;
}

async function kratosPasswordLogin(identifier: string, password: string) {
  const flowRes = await fetch(`${KRATOS_PUB}/self-service/login/api`);
  const flow = (await flowRes.text().then((t) => extJsonParse(t))) as { id: string };
  const r = await fetch(`${KRATOS_PUB}/self-service/login?flow=${flow.id}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: extJsonStringify({ method: "password", identifier, password }),
  });
  return { status: r.status, body: (await r.text().then((t) => extJsonParse(t)).catch(() => null)) as Record<string, any> | null };
}

/** Enroll TOTP through the proven settings API flow (probe-measured path). */
async function enrollTotp(sessionToken: string): Promise<string | null> {
  const sfRes = await fetch(`${KRATOS_PUB}/self-service/settings/api`, {
    headers: { accept: "application/json", authorization: `Bearer ${sessionToken}` },
  });
  const sf = (await sfRes.text().then((t) => extJsonParse(t))) as { id: string; ui?: { nodes?: any[] } };
  const secret = sf.ui?.nodes?.find(
    (n) => n.group === "totp" && n.attributes?.id === "totp_secret_key",
  )?.attributes?.text?.text;
  if (!secret) return null;
  const r = await fetch(`${KRATOS_PUB}/self-service/settings?flow=${sf.id}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${sessionToken}` },
    body: extJsonStringify({ method: "totp", totp_code: totp(secret) }),
  });
  if (r.status >= 300) return null;
  return secret;
}

beforeAll(async () => {
  try {
    const probe = await fetch(`${BASE_URL}/api/v1/health`, { signal: AbortSignal.timeout(4000) });
    laneReachable = probe.status < 500;
  } catch {
    laneReachable = false;
  }
  if (!laneReachable) {
    console.log("lane lancelot unreachable — skip-cleanly");
    return;
  }
  if (!DATABASE_URL) throw new Error("DATABASE_URL required for fixtures");
  const pool = new Pool({ connectionString: DATABASE_URL });

  try {
    const orgRow = await pool.query(
      `SELECT idp_org FROM public.user_profiles WHERE idp_username = 'admin' LIMIT 1`,
    );
    fixtureOrg = orgRow.rows[0]?.idp_org ?? null;
    if (!fixtureOrg) throw new Error("fixture org unresolvable — admin row carries no idp_org");

    // fixture identity in kratos — composite login_id per the corrected design
    const loginId = compositeLoginId(fixtureOrg, PROBE_USERNAME);
    const create = await kratosAdmin("/identities", {
      method: "POST",
      body: extJsonStringify({
        schema_id: "default",
        traits: {
          login_id: loginId,
          email: `${PROBE_USERNAME}@probe.local`,
          org_code: fixtureOrg,
          name: { first: "Probe", last: "E22" },
        },
        credentials: { password: { config: { password: PROBE_PASSWORD } } },
      }),
    });
    if (create.status !== 201 && create.status !== 200) {
      throw new Error(`kratos identity create failed: ${create.status} ${await create.text()}`);
    }
    const identity = (await create.text().then((t) => extJsonParse(t))) as { id: string };
    kratosIdentityId = identity.id;

    // enroll TOTP via the proven settings path (probe machinery, measured green)
    const boot = await kratosPasswordLogin(loginId, PROBE_PASSWORD);
    totpSecret = boot.body?.session_token ? await enrollTotp(boot.body.session_token) : null;
    if (!totpSecret) {
      const boot2 = await kratosPasswordLogin(loginId, PROBE_PASSWORD);
      totpSecret = boot2.body?.session_token ? await enrollTotp(boot2.body.session_token) : null;
    }
    if (!totpSecret) throw new Error("fixture TOTP enrollment failed twice — probe path broken");

    // fixture platform profile row — response registry, with a probe role so
    // the no-roles 403 gate stays out of the way of the contract under test
    profileUuid = randomUUID();
    await pool.query(
      `INSERT INTO public.user_profiles
         (uuid, idp_code, idp_org, idp_username, email, display_name, roles,
          onboarding_completed, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, true, 'probe-e22', 'probe-e22')`,
      [
        profileUuid,
        kratosIdentityId,
        fixtureOrg,
        PROBE_USERNAME,
        `${PROBE_USERNAME}@probe.local`,
        "Probe E22",
        extJsonStringify(["probe-role"]),
      ],
    );
  } finally {
    await pool.end().catch(() => {});
  }
});

afterAll(async () => {
  if (kratosIdentityId) {
    await kratosAdmin(`/identities/${kratosIdentityId}`, { method: "DELETE" }).catch(() => {});
  }
  if (profileUuid && DATABASE_URL) {
    const pool = new Pool({ connectionString: DATABASE_URL });
    await pool.query(`DELETE FROM public.user_profiles WHERE uuid = $1`, [profileUuid]).catch(() => {});
    await pool.end().catch(() => {});
  }
});

function parseSetCookies(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  for (const header of res.headers.getSetCookie()) {
    const [pair] = header.split(";");
    const idx = pair!.indexOf("=");
    out[pair!.slice(0, idx)] = pair!.slice(idx + 1);
  }
  return out;
}

function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const [, payload] = jwt.split(".");
  return extJsonParse(Buffer.from(payload!, "base64url").toString("utf8"));
}

describe("E2.2 — MFA step-up on the ory chain", () => {
  it("MFA user login — mfa_required contract, zero cookies, verify completes the session with truthful assurance", async () => {
    if (!laneReachable) return;

    // ── leg 1: password login on the MFA-enrolled user. The answer must be
    // the challenge contract, NEVER a session. ──────────────────────────────
    const login = await fetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: extJsonStringify({ username: PROBE_USERNAME, password: PROBE_PASSWORD }),
    });
    expect(login.status).toBe(200);
    const loginCookies = parseSetCookies(login);
    // nothing minted yet — neither the ory pair nor the legacy pair
    expect(loginCookies.pb_at).toBeUndefined();
    expect(loginCookies.pb_rt).toBeUndefined();
    expect(loginCookies.access_token).toBeUndefined();
    expect(loginCookies.refresh_token).toBeUndefined();

    const loginBody = (await login.text().then((t) => extJsonParse(t))) as Record<string, any>;
    expect(loginBody.mfa_required).toBe(true);
    expect(typeof loginBody.mfa_challenge_token).toBe("string");
    expect(loginBody.mfa_challenge_token.length).toBeGreaterThan(0);
    expect(loginBody.success).toBe(false);
    expect(loginBody.user).toBeUndefined();
    // the factor list the FE renders: at least one totp entry with an opaque
    // factor_id (echoed back at verify — FE contract, MfaChallenge.svelte:89-92)
    expect(Array.isArray(loginBody.available_factors)).toBe(true);
    const totpFactor = (loginBody.available_factors as any[]).find((f) => f.factor_type === "totp");
    expect(totpFactor).toBeTruthy();
    expect(typeof totpFactor.factor_id).toBe("string");

    const challengeToken = loginBody.mfa_challenge_token as string;

    // ── leg 2: a wrong TOTP code fails — still zero cookies ───────────────
    const wrong = await fetch(`${BASE_URL}/api/v1/auth/mfa/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: extJsonStringify({
        mfa_challenge_token: challengeToken,
        factor_id: totpFactor.factor_id,
        code: "000000",
      }),
    });
    expect(wrong.status).toBeGreaterThanOrEqual(400);
    expect(Object.keys(parseSetCookies(wrong))).toHaveLength(0);

    // ── leg 3: the right TOTP code completes the login ─────────────────────
    const verify = await fetch(`${BASE_URL}/api/v1/auth/mfa/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: extJsonStringify({
        mfa_challenge_token: challengeToken,
        factor_id: totpFactor.factor_id,
        code: totp(totpSecret!),
      }),
    });
    expect(verify.status).toBe(200);
    const verifyBody = (await verify.text().then((t) => extJsonParse(t))) as Record<string, any>;
    expect(verifyBody.success).toBe(true);
    expect(verifyBody.user).toBeTruthy();
    expect(verifyBody.user.username).toBe(PROBE_USERNAME);
    expect(verifyBody.user.idp_code).toBe(kratosIdentityId);
    expect(verifyBody.user.organization).toBe(fixtureOrg);
    expect(Array.isArray(verifyBody.user.roles)).toBe(true);
    // expires_at is the epoch-ms integer the server builds from the token exp.
    // The wire contract is the integer VALUE — ext-json revives wire integers
    // as bigint client-side by design, so the honest assertion is the numeric
    // truth, never the JS type (unsatisfiable by construction post ext-json).
    expect(Number(verifyBody.user.expires_at)).toBeGreaterThan(Date.now());

    const cookies = parseSetCookies(verify);
    expect(typeof cookies.pb_at).toBe("string");
    expect(typeof cookies.pb_rt).toBe("string");
    expect(cookies.access_token).toBeUndefined();
    expect(cookies.refresh_token).toBeUndefined();

    // ── leg 4: assurance truth — the token tells HOW the user authenticated.
    // MEASURED location (login-chain.spec.mjs:433-440, 2026-12-28): consent-
    // injected assurance surfaces in the `ext` container of the access-token
    // JWT — the pipe the frontier itself consumes. A token that hides the
    // step-up is a lie by omission, never acceptable. ──────────────────────
    const claims = decodeJwtPayload(cookies.pb_at!);
    expect(claims.sub).toBe(kratosIdentityId);
    const ext = (claims.ext as Record<string, unknown> | undefined) ?? {};
    const extAmr = (ext.amr as string[] | undefined) ?? [];
    const extAcr = String(ext.acr ?? "");
    const tellsMfa = extAmr.includes("totp") || extAcr.includes("aal2");
    expect(tellsMfa).toBe(true);

    // ── leg 5: the session is immediately usable ───────────────────────────
    const me = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { cookie: `pb_at=${cookies.pb_at}` },
    });
    expect(me.status).toBe(200);

    // ── leg 6: the challenge token is single-use — replay must fail ────────
    const replay = await fetch(`${BASE_URL}/api/v1/auth/mfa/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: extJsonStringify({
        mfa_challenge_token: challengeToken,
        factor_id: totpFactor.factor_id,
        code: totp(totpSecret!),
      }),
    });
    expect(replay.status).toBeGreaterThanOrEqual(400);
    expect(Object.keys(parseSetCookies(replay))).toHaveLength(0);
  });

  it("MFA user wrong password — uniform failure, never a challenge leak", async () => {
    if (!laneReachable) return;
    const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: extJsonStringify({ username: PROBE_USERNAME, password: "wrong-password" }),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    const body = (await res.text().then((t) => extJsonParse(t)).catch(() => ({}))) as Record<string, any>;
    expect(body.mfa_required).toBeUndefined();
    expect(Object.keys(parseSetCookies(res))).toHaveLength(0);
  });
});
