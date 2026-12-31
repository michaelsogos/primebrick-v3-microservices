/**
 * W3.5-A — recovery-codes custody ceremony + kratos-native step-up contract.
 * LIVE-STACK spec, same discipline as mfa-passkey-ory.spec.ts.
 *
 * THE END-USER RESULTS under contract — what a person experiences:
 *
 *  1. ENROLLMENT CEREMONY full circle — re-verify password, receive
 *     secret+QR+recovery codes, prove custody by echoing ONE recovery code
 *     plus the 6-digit app code; from that moment login mandates the second
 *     factor. The custody echo is MANDATORY: the ceremony never activates
 *     the factor without it (the KMS anchor-ceremony invariant translated:
 *     the parachute exists before the factor activates).
 *  2. CUSTODY GATE abort-harmless — a WRONG echo rejects the finish and
 *     NOTHING is committed: login stays password-only. The SAME enrollment
 *     token then retries with the correct echo and completes — a failed
 *     attempt never burns the ceremony.
 *  3. LOST-PHONE LOGIN — the enrolled user logs in with a recovery code
 *     instead of the app code: full session minted. This is the non-vacuous
 *     proof the codes PERSIST: pre-wave they were emitted but never
 *     confirmed to the engine, so this leg could never pass.
 *  4. SINGLE-USE — the same recovery code never works twice (engine-native).
 *  5. STEP-UP with a recovery code — the sensitive-action proof accepts it
 *     and mints the action authorization. Non-vacuous by construction: the
 *     pre-wave machinery verified against a PG-mirrored TOTP secret copy and
 *     physically had no recovery codes to check.
 *  6. STEP-UP regression — the 6-digit app code still mints the token, a
 *     wrong code is rejected.
 *  7. PG MIRROR DEATH — after enrollment the user_mfa_factors row carries
 *     NO totp_secret_encrypted copy: the secret lives only in the identity
 *     engine. Combined with leg 6 passing, the verification path is proven
 *     kratos-native (nothing local exists to compute against).
 *  8. QR IN-PERIMETER — the enrollment surface carries the QR as a
 *     server-rendered data-uri image, never material for an external
 *     rendering service.
 *
 * DOCUMENTED SEAMS: the TOTP code is computed offline from the emitted
 * secret (HMAC-SHA1 RFC 6238 — what the authenticator app computes); the
 * recovery echo plays exactly what the user types into the ceremony form.
 *
 * Non-destructive doctrine: RUN-unique artifacts, teardown deletes kratos
 * identities + rows created by this run; the platform admin row untouched.
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { newUuidV7 } from "@primebrick/dal-pg";
import { createHmac } from "node:crypto";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:5173";
const KRATOS_ADMIN = process.env.SPEC_KRATOS_ADMIN ?? "http://localhost:4434";
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const RUN = Date.now().toString(36);
let serverReachable = false;
let org = "";
const createdIdentityIds: string[] = [];
const createdProfileUuids: string[] = [];
const PASSWORD = "W35-Custody-Password-123!";

// ─── offline TOTP (RFC 6238 — what the app computes) ─────────────────────────
function base32Decode(input: string): Buffer {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = input.replace(/=+$/, "").toUpperCase();
  let bits = 0,
    value = 0;
  const out: number[] = [];
  for (const c of clean) {
    const i = A.indexOf(c);
    if (i < 0) continue;
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
function totpCode(secretBase32: string, whenMs: number = Date.now()): string {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(whenMs / 30000);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", key).update(buf).digest();
  const off = h[h.length - 1] & 0xf;
  const code = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(code % 1000000).padStart(6, "0");
}
/** The same credential never accepts the same code twice inside one window —
 *  when a leg needs two TOTP proofs close together, wait out the window edge. */
async function waitNextWindow(): Promise<void> {
  const ms = 30000 - (Date.now() % 30000) + 250;
  await new Promise((r) => setTimeout(r, ms));
}

// ─── harness (byte-faithful from mfa-passkey-ory.spec.ts) ────────────────────
async function kratosAdmin(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${KRATOS_ADMIN}/admin${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
}
async function createFixtureUser(username: string, password: string): Promise<{ identityId: string; profileUuid: string }> {
  const loginId = `${org}:${username}`;
  const createRes = await kratosAdmin("/identities", {
    method: "POST",
    body: extJsonStringify({
      schema_id: "default",
      traits: {
        login_id: loginId,
        email: `${username}@e2e.local`,
        org_code: org,
        name: { first: username, last: "" },
      },
      credentials: { password: { config: { password } } },
    }),
  });
  if (createRes.status !== 201) throw new Error(`fixture kratos creation failed: ${createRes.status}`);
  const identityId = ((await createRes.text().then((t) => extJsonParse(t))) as { id: string }).id;
  createdIdentityIds.push(identityId);
  const profileUuid = newUuidV7();
  const roles = extJsonStringify([{ name: "test-role", display_name: "test-role", owner: org }]);
  await pool.query(
    `INSERT INTO public.user_profiles
       (uuid, idp_code, email, display_name, idp_org, idp_username, avatar_color, avatar_initials,
        idp_is_admin, idp_is_verified, idp_email_verified, roles, last_synced_at,
        created_at, created_by, updated_at, updated_by, version,
        auth_method_enforcer_dismissed, onboarding_completed)
     VALUES ($1,$2,$3,$4,$5,$6,'#4f46e5','TU',false,true,true,$7::jsonb,NOW(),NOW(),'w35-spec',NOW(),'w35-spec',1,true,true)`,
    [profileUuid, identityId, `${username}@e2e.local`, username, org, username, roles],
  );
  createdProfileUuids.push(profileUuid);
  return { identityId, profileUuid };
}
function cookieHeaderOf(cookies: string[]): string {
  const out: Record<string, string> = {};
  for (const header of cookies) {
    const [pair] = header.split(";");
    const idx = pair.indexOf("=");
    out[pair.slice(0, idx).trim()] = pair.slice(idx + 1);
  }
  return Object.entries(out)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}
async function loginUser(username: string, password: string): Promise<{ status: number; cookies: string[]; body: any }> {
  const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: extJsonStringify({ username, password }),
  });
  const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  const body = await res.text().then((t) => extJsonParse(t)).catch(() => null);
  return { status: res.status, cookies, body };
}
async function authedPost(cookieHeader: string, path: string, body: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { cookie: cookieHeader, "content-type": "application/json" },
    body: extJsonStringify(body),
  });
  return { status: res.status, body: await res.text().then((t) => extJsonParse(t)).catch(() => null) };
}

beforeAll(async () => {
  try {
    const res = await fetch(`${BASE_URL}/api/v1/health`, { signal: AbortSignal.timeout(3000) });
    serverReachable = res.status < 500;
  } catch {
    serverReachable = false;
  }
  if (!serverReachable) return;
  const orgRow = await pool.query(`SELECT idp_org FROM public.user_profiles WHERE idp_username = 'admin' LIMIT 1`);
  org = orgRow.rows[0]?.idp_org ?? "acme";
});
afterAll(async () => {
  for (const id of createdIdentityIds) {
    await kratosAdmin(`/identities/${id}`, { method: "DELETE" }).catch(() => undefined);
  }
  for (const uuid of createdProfileUuids) {
    await pool.query(`DELETE FROM public.user_profiles WHERE uuid = $1`, [uuid]).catch(() => undefined);
  }
  await pool.end();
});

/** Ceremony helper — plays the full enrollment the way the FE ceremony does:
 *  begin (password re-verify) → finish with echo + app code. */
async function playEnrollment(cookie: string) {
  const begin = await authedPost(cookie, "/api/v1/auth/mfa/enroll/begin", { current_password: PASSWORD });
  expect(begin.status).toBe(200);
  const codes: string[] = begin.body.recovery_codes ?? [];
  const finish = await authedPost(cookie, "/api/v1/auth/mfa/enroll/finish", {
    enrollment_token: begin.body.enrollment_token,
    passcode: totpCode(begin.body.secret),
    recovery_echo: codes[0],
  });
  return { begin, codes, finish };
}
/** Logs in and, when the answer is mfa_required, completes with the given
 *  second-factor code (app code or recovery code — the wire is shape-driven).
 *  Returns the verify leg outcome when MFA ran, the bare login otherwise. */
async function loginWithSecondFactor(username: string, code: string): Promise<{ status: number; cookies: string[]; body: any }> {
  const login = await loginUser(username, PASSWORD);
  if (!login.body?.mfa_required) return login;
  const factors = login.body?.available_factors ?? [];
  const verify = await fetch(`${BASE_URL}/api/v1/auth/mfa/verify`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: extJsonStringify({
      mfa_challenge_token: login.body.mfa_challenge_token,
      factor_id: factors[0]?.factor_id,
      code,
    }),
  });
  const cookies = typeof verify.headers.getSetCookie === "function" ? verify.headers.getSetCookie() : [];
  const body = await verify.text().then((t) => extJsonParse(t)).catch(() => null);
  return { status: verify.status, cookies, body };
}

describe("W3.5-A custody ceremony + kratos-native step-up", () => {
  it("leg 1 — enrollment completes only through the custody echo, then login mandates the factor", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const username = `w35l1${RUN}`;
    await createFixtureUser(username, PASSWORD);
    const login = await loginUser(username, PASSWORD);
    expect(login.status).toBe(200);
    const cookie = cookieHeaderOf(login.cookies);

    const { begin, codes, finish } = await playEnrollment(cookie);
    expect(codes.length).toBeGreaterThanOrEqual(8);
    expect(finish.status).toBe(200);

    // from now the password alone is not enough
    const relogin = await loginUser(username, PASSWORD);
    expect(relogin.body?.mfa_required).toBe(true);
    await waitNextWindow();
    const completed = await loginWithSecondFactor(username, totpCode(begin.body.secret));
    expect(completed.status).toBe(200);
    expect(cookieHeaderOf(completed.cookies)).toContain("pb_at=");
  }, 120000);

  it("leg 2 — custody gate: wrong echo commits NOTHING, the same token retries and completes", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const username = `w35l2${RUN}`;
    await createFixtureUser(username, PASSWORD);
    const login = await loginUser(username, PASSWORD);
    const cookie = cookieHeaderOf(login.cookies);

    const begin = await authedPost(cookie, "/api/v1/auth/mfa/enroll/begin", { current_password: PASSWORD });
    expect(begin.status).toBe(200);
    const codes: string[] = begin.body.recovery_codes ?? [];

    // missing echo — the wire itself refuses (custody is never optional)
    const noEcho = await authedPost(cookie, "/api/v1/auth/mfa/enroll/finish", {
      enrollment_token: begin.body.enrollment_token,
      passcode: totpCode(begin.body.secret),
    });
    expect(noEcho.status).toBeGreaterThanOrEqual(400);

    // wrong echo — rejected, and NOTHING is active: login stays password-only
    const wrongEcho = await authedPost(cookie, "/api/v1/auth/mfa/enroll/finish", {
      enrollment_token: begin.body.enrollment_token,
      passcode: totpCode(begin.body.secret),
      recovery_echo: "zzzz9999",
    });
    expect(wrongEcho.status).toBeGreaterThanOrEqual(400);
    const probeLogin = await loginUser(username, PASSWORD);
    expect(probeLogin.status).toBe(200);
    expect(probeLogin.body?.mfa_required ?? false).toBe(false);

    // the SAME token retries with the correct echo — failed attempts never burn
    const retry = await authedPost(cookie, "/api/v1/auth/mfa/enroll/finish", {
      enrollment_token: begin.body.enrollment_token,
      passcode: totpCode(begin.body.secret),
      recovery_echo: codes[0],
    });
    expect(retry.status).toBe(200);
    const proofLogin = await loginUser(username, PASSWORD);
    expect(proofLogin.body?.mfa_required).toBe(true);
  }, 120000);

  it("leg 3 — lost phone: login completes with a recovery code (persistence proven by use)", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const username = `w35l3${RUN}`;
    await createFixtureUser(username, PASSWORD);
    const login = await loginUser(username, PASSWORD);
    const cookie = cookieHeaderOf(login.cookies);
    const { codes, finish } = await playEnrollment(cookie);
    expect(finish.status).toBe(200);

    const completed = await loginWithSecondFactor(username, codes[1]);
    expect(completed.status).toBe(200);
    expect(cookieHeaderOf(completed.cookies)).toContain("pb_at=");
  }, 120000);

  it("leg 4 — a recovery code never works twice", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const username = `w35l4${RUN}`;
    await createFixtureUser(username, PASSWORD);
    const login = await loginUser(username, PASSWORD);
    const cookie = cookieHeaderOf(login.cookies);
    const { codes, finish } = await playEnrollment(cookie);
    expect(finish.status).toBe(200);

    const first = await loginWithSecondFactor(username, codes[2]);
    expect(first.status).toBe(200);
    const replay = await loginWithSecondFactor(username, codes[2]);
    expect(replay.status).toBeGreaterThanOrEqual(400);
  }, 120000);

  it("leg 5 — step-up accepts a recovery code (the non-vacuous re-point proof)", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const username = `w35l5${RUN}`;
    await createFixtureUser(username, PASSWORD);
    const login = await loginUser(username, PASSWORD);
    const cookie = cookieHeaderOf(login.cookies);
    const { codes, finish } = await playEnrollment(cookie);
    expect(finish.status).toBe(200);

    // a fresh full session (recovery code completes login) — then the step-up chain
    await waitNextWindow();
    const sessionLogin = await loginWithSecondFactor(username, codes[3]);
    expect(sessionLogin.status).toBe(200);
    const fullSession = cookieHeaderOf(sessionLogin.cookies);

    const initiate = await authedPost(fullSession, "/api/v1/auth/mfa/step-up/initiate", {
      action: "config_entry.delete",
      target_resource: `w35-probe-${RUN}`,
    });
    expect(initiate.status).toBe(200);
    const factorId = (initiate.body.available_factors ?? [])[0]?.factor_id;

    const verify = await authedPost(fullSession, "/api/v1/auth/mfa/step-up/verify", {
      mfa_challenge_token: initiate.body.mfa_challenge_token,
      factor_id: factorId,
      code: codes[4],
    });
    expect(verify.status).toBe(200);
    expect(typeof verify.body?.action_authorization_token).toBe("string");
  }, 120000);

  it("leg 6 — step-up regression: app code mints, wrong code rejected", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const username = `w35l6${RUN}`;
    await createFixtureUser(username, PASSWORD);
    const login = await loginUser(username, PASSWORD);
    const cookie = cookieHeaderOf(login.cookies);
    const { begin, finish } = await playEnrollment(cookie);
    expect(finish.status).toBe(200);

    await waitNextWindow();
    const sessionLogin = await loginWithSecondFactor(username, totpCode(begin.body.secret));
    expect(sessionLogin.status).toBe(200);
    const fullSession = cookieHeaderOf(sessionLogin.cookies);

    const initiate = await authedPost(fullSession, "/api/v1/auth/mfa/step-up/initiate", {
      action: "config_entry.delete",
      target_resource: `w35-probe-${RUN}`,
    });
    expect(initiate.status).toBe(200);
    const factorId = (initiate.body.available_factors ?? [])[0]?.factor_id;

    const wrong = await authedPost(fullSession, "/api/v1/auth/mfa/step-up/verify", {
      mfa_challenge_token: initiate.body.mfa_challenge_token,
      factor_id: factorId,
      code: "000000",
    });
    expect(wrong.status).toBeGreaterThanOrEqual(400);

    await waitNextWindow();
    const right = await authedPost(fullSession, "/api/v1/auth/mfa/step-up/verify", {
      mfa_challenge_token: initiate.body.mfa_challenge_token,
      factor_id: factorId,
      code: totpCode(begin.body.secret),
    });
    expect(right.status).toBe(200);
    expect(typeof right.body?.action_authorization_token).toBe("string");
  }, 120000);

  it("leg 7 — the TOTP secret never lands in our database (mirror death)", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const username = `w35l7${RUN}`;
    const { profileUuid } = await createFixtureUser(username, PASSWORD);
    const login = await loginUser(username, PASSWORD);
    const cookie = cookieHeaderOf(login.cookies);
    const { finish } = await playEnrollment(cookie);
    expect(finish.status).toBe(200);

    const rows = await pool.query(`SELECT totp_secret_encrypted FROM public.user_mfa_factors WHERE user_profile_uuid = $1`, [profileUuid]);
    for (const row of rows.rows) {
      expect(row.totp_secret_encrypted ?? null).toBeNull();
    }
  }, 120000);

  it("leg 8 — the QR rides the wire as an in-perimeter data-uri image", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const username = `w35l8${RUN}`;
    await createFixtureUser(username, PASSWORD);
    const login = await loginUser(username, PASSWORD);
    const cookie = cookieHeaderOf(login.cookies);
    const begin = await authedPost(cookie, "/api/v1/auth/mfa/enroll/begin", { current_password: PASSWORD });
    expect(begin.status).toBe(200);
    const qr = begin.body.qr_image_data_uri ?? "";
    expect(qr.startsWith("data:image/")).toBe(true);
  }, 120000);
});
