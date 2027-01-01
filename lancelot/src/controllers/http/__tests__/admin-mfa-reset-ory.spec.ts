/**
 * admin-mfa-reset-ory.spec.ts — W3.5-C result contract: the admin MFA reset
 * ("lost phone") full journey on the ory chain. LIVE-STACK spec, same
 * discipline as mfa-passkey-ory.spec.ts / mfa-custody-stepup.spec.ts.
 *
 * THE END-USER RESULTS under contract — the verbatim user journey:
 *
 *  enrollment → telefono perso → admin senza MFA tenta e resta bloccato →
 *  admin con MFA esegue il reset con step-up + motivo + flag passkey →
 *  sessioni utente morte → evento visibile in security_anomalies →
 *  login plain → enforcement secondo policy → re-enrollment telefono nuovo →
 *  vecchio telefono morto ovunque.
 *
 * Legs:
 *  1. victim enrollment (TOTP + passkey) — login mandates the factor.
 *  2. admin WITHOUT factors: step-up initiate answers MFA_NO_FACTORS and the
 *     reset endpoint refuses the call without a token — the operator is
 *     physically blocked (ENROLL_REQUIRED semantics, ratifica P3).
 *  3. admin WITH factors: reset refuses without token (403 step-up), refuses
 *     without reason (400), completes with step-up token + reason + flag.
 *  4. the victim's pre-reset session is dead (401) — stolen-session bypass
 *     closed by construction.
 *  5. the MFA_RESET_BY_ADMIN event lands in bedivere.security_anomalies with
 *     victim actor, the reason in evidence.
 *  6. victim login reverts to password-only; /me carries has_mfa=false,
 *     has_passkey=false, mfa_reenroll_required=true; the PG mirrors are dead.
 *  7. dismiss of the enrollment enforcer is REFUSED while the flag is up.
 *  8. re-enrollment on the "new phone" clears the reenroll flag.
 *  9. the old phone is dead everywhere: the kratos identity carries none of
 *     the pre-reset credentials and an old-secret code never verifies.
 *
 * Non-destructive doctrine: RUN-unique artifacts, teardown deletes kratos
 * identities + rows created by this run; the platform admin row untouched.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { newUuidV7 } from "@primebrick/dal-pg";
import { createHash, createHmac, generateKeyPairSync, randomBytes } from "node:crypto";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:5173";
const KRATOS_ADMIN = process.env.SPEC_KRATOS_ADMIN ?? "http://localhost:4434";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const RUN = Date.now().toString(36);
const PASSWORD = "W35C-Probe-Password-123!";
const RESET_REASON = `lost phone — run ${RUN}`;

let serverReachable = false;
let org = "";

const createdIdentityIds: string[] = [];
const createdProfileUuids: string[] = [];

// ─── software authenticator (byte-faithful from mfa-passkey-ory.spec.ts) ────

const b64u = (buf: Buffer | Uint8Array): string => Buffer.from(buf).toString("base64url");
const b64uDec = (s: string): Buffer => Buffer.from(s, "base64url");

function cborHead(major: number, len: number): Buffer {
  const m = major << 5;
  if (len < 24) return Buffer.from([m | len]);
  if (len < 256) return Buffer.from([m | 24, len]);
  return Buffer.from([m | 25, (len >> 8) & 0xff, len & 0xff]);
}
function cbor(v: number | string | Buffer | Map<number | string, unknown>): Buffer {
  if (typeof v === "number") return cborHead(v >= 0 ? 0 : 1, v >= 0 ? v : -1 - v);
  if (typeof v === "string") {
    const b = Buffer.from(v, "utf8");
    return Buffer.concat([cborHead(3, b.length), b]);
  }
  if (Buffer.isBuffer(v)) return Buffer.concat([cborHead(2, v.length), v]);
  if (v instanceof Map) {
    const parts: Buffer[] = [cborHead(5, v.size)];
    for (const [k, x] of v) {
      parts.push(cbor(k as never), cbor(x as never));
    }
    return Buffer.concat(parts);
  }
  throw new Error("cbor: unsupported");
}

function makeCredential(challengeB64: string, rpId: string, origin: string) {
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const x = b64uDec(jwk.x);
  const y = b64uDec(jwk.y);
  const credId = randomBytes(32);
  const coseKey = cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, x], [-3, y]]));
  const rpHash = createHash("sha256").update(rpId).digest();
  const aaguid = Buffer.alloc(16);
  const credIdLen = Buffer.alloc(2);
  credIdLen.writeUInt16BE(credId.length);
  const authData = Buffer.concat([rpHash, Buffer.from([0x41]), Buffer.alloc(4), aaguid, credIdLen, credId, coseKey]);
  const attestationObject = cbor(
    new Map<string, unknown>([
      ["fmt", "none"],
      ["attStmt", new Map()],
      ["authData", authData],
    ]),
  );
  const clientDataJSON = extJsonStringify({ type: "webauthn.create", challenge: challengeB64, origin, crossOrigin: false });
  return {
    response: {
      id: b64u(credId),
      rawId: b64u(credId),
      type: "public-key",
      response: {
        attestationObject: b64u(attestationObject),
        clientDataJSON: b64u(Buffer.from(clientDataJSON)),
      },
    },
  };
}

// ─── RFC 6238 TOTP (what the authenticator app computes) ────────────────────

function base32Decode(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = input.replace(/=+$/, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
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

function totpCode(secretBase32: string, whenMs: number = Date.now()): string {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(whenMs / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", key).update(buf).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const code = ((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(code % 1000000).padStart(6, "0");
}

async function waitNextWindow(): Promise<void> {
  const ms = 30000 - (Date.now() % 30000) + 250;
  await new Promise((r) => setTimeout(r, ms));
}

// ─── shared harness (same shape as the W3/W3.5 family) ─────────────────────

async function kratosAdmin(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${KRATOS_ADMIN}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
  });
}

async function createFixtureUser(
  username: string,
  password: string,
  rolesJson: string,
): Promise<{ identityId: string; profileUuid: string }> {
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
  await pool.query(
    `INSERT INTO public.user_profiles
       (uuid, idp_code, email, display_name, idp_org, idp_username, avatar_color, avatar_initials,
        idp_is_admin, idp_is_verified, idp_email_verified, roles, last_synced_at,
        created_at, created_by, updated_at, updated_by, version,
        auth_method_enforcer_dismissed, onboarding_completed)
     VALUES ($1,$2,$3,$4,$5,$6,'#4f46e5','TU',false,true,true,$7::jsonb,NOW(),NOW(),'w35c-spec',NOW(),'w35c-spec',1,true,true)`,
    [profileUuid, identityId, `${username}@e2e.local`, username, org, username, rolesJson],
  );
  createdProfileUuids.push(profileUuid);
  return { identityId, profileUuid };
}

function parseSetCookies(cookies: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const header of cookies) {
    const [pair] = header.split(";");
    const idx = pair.indexOf("=");
    out[pair.slice(0, idx).trim()] = pair.slice(idx + 1);
  }
  return out;
}

function cookieHeaderOf(cookies: string[]): string {
  const parsed = parseSetCookies(cookies);
  return Object.entries(parsed).map(([k, v]) => `${k}=${v}`).join("; ");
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

/** Login then complete the second factor when mandated — the full chain. */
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

async function authedPost(cookieHeader: string, path: string, body: unknown, extraHeaders?: Record<string, string>): Promise<{ status: number; body: any }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: cookieHeader, ...extraHeaders },
    body: extJsonStringify(body ?? {}),
  });
  return { status: res.status, body: await res.text().then((t) => extJsonParse(t)).catch(() => null) };
}

async function authedGet(cookieHeader: string, path: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`${BASE_URL}${path}`, { headers: { cookie: cookieHeader } });
  return { status: res.status, body: await res.text().then((t) => extJsonParse(t)).catch(() => null) };
}

/** TOTP enrollment full custody ceremony — begin + finish with echo. */
async function playTotpEnrollment(cookie: string): Promise<{ secret: string; codes: string[] }> {
  const begin = await authedPost(cookie, "/api/v1/auth/mfa/enroll/begin", { current_password: PASSWORD });
  expect(begin.status).toBe(200);
  const codes: string[] = begin.body.recovery_codes ?? [];
  const finish = await authedPost(cookie, "/api/v1/auth/mfa/enroll/finish", {
    enrollment_token: begin.body.enrollment_token,
    passcode: totpCode(begin.body.secret),
    recovery_echo: codes[0],
  });
  expect(finish.status).toBe(200);
  return { secret: begin.body.secret, codes };
}

/** Passkey enrollment ceremony with the software authenticator. */
async function playPasskeyEnrollment(cookie: string): Promise<void> {
  const begin = await authedPost(cookie, "/api/v1/auth/webauthn/signup/begin", { current_password: PASSWORD });
  expect(begin.status).toBe(200);
  const publicKey = begin.body?.options?.publicKey;
  const cred = makeCredential(publicKey.challenge, publicKey.rp.id, "http://localhost:5173");
  const finish = await authedPost(cookie, "/api/v1/auth/webauthn/signup/finish", {
    nonce: begin.body.nonce,
    credential: cred.response,
  });
  expect(finish.status).toBe(200);
}

/** Step-up ceremony — initiate + verify, returns the single-use action token. */
async function playStepUp(cookie: string, secret: string, action: string, targetResource: string): Promise<string> {
  const initiate = await authedPost(cookie, "/api/v1/auth/mfa/step-up/initiate", {
    action,
    target_resource: targetResource,
  });
  expect(initiate.status).toBe(200);
  const factorId = (initiate.body.available_factors ?? [])[0]?.factor_id;
  const verify = await authedPost(cookie, "/api/v1/auth/mfa/step-up/verify", {
    mfa_challenge_token: initiate.body.mfa_challenge_token,
    factor_id: factorId,
    code: totpCode(secret),
  });
  expect(verify.status).toBe(200);
  expect(typeof verify.body?.action_authorization_token).toBe("string");
  return verify.body.action_authorization_token;
}

// ─── shared journey state — the legs are ONE continuous story ──────────────

const victim = { username: `w35cv${RUN}`, identityId: "", profileUuid: "", cookie: "", secret: "", oldSecret: "", version: 1 };
const adminPlain = { username: `w35ca1${RUN}`, cookie: "" };
const adminMfa = { username: `w35ca2${RUN}`, cookie: "", secret: "" };

beforeAll(async () => {
  // anti-vacuity guard: the probe runs in seconds, the brick boot takes
  // minutes — wait for the public config plane before declaring reachability.
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/v1/auth/config`, { signal: AbortSignal.timeout(3000) });
      if (res.status === 200) {
        serverReachable = true;
        break;
      }
    } catch {
      // not yet — keep polling
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (!serverReachable) return;

  const orgRow = await pool.query(`SELECT idp_org FROM public.user_profiles WHERE idp_username = 'admin' LIMIT 1`);
  org = orgRow.rows[0]?.idp_org ?? "acme";

  const victimRoles = extJsonStringify([{ name: "test-role", display_name: "test-role", owner: org }]);
  const adminRoles = extJsonStringify([{ name: "administrators", display_name: "Administrators", owner: org }]);

  const v = await createFixtureUser(victim.username, PASSWORD, victimRoles);
  victim.identityId = v.identityId;
  victim.profileUuid = v.profileUuid;
  await createFixtureUser(adminPlain.username, PASSWORD, adminRoles);
  await createFixtureUser(adminMfa.username, PASSWORD, adminRoles);
}, 150000);

afterAll(async () => {
  for (const id of createdIdentityIds) {
    await kratosAdmin(`/identities/${id}`, { method: "DELETE" }).catch(() => undefined);
  }
  for (const uuid of createdProfileUuids) {
    await pool.query(`DELETE FROM public.user_profiles WHERE uuid = $1`, [uuid]).catch(() => undefined);
  }
  await pool.end();
});

// ─── the contract ────────────────────────────────────────────────────────────

describe("W3.5-C — admin MFA reset, the lost-phone full journey", () => {
  it("leg 1 — victim enrollment: TOTP + passkey enrolled, login mandates the factor", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const login = await loginUser(victim.username, PASSWORD);
    expect(login.status).toBe(200);
    victim.cookie = cookieHeaderOf(login.cookies);

    const { secret } = await playTotpEnrollment(victim.cookie);
    victim.secret = secret;
    victim.oldSecret = secret;

    // the passkey enrollment rides the ELEVATED session — measured kratos
    // physics: once the identity carries a second factor, the settings flow
    // demands aal2 (403 on the pre-enrollment aal1 cookie). This IS the real
    // user journey: enroll TOTP → next login proves the factor → sensitive
    // operations happen in the elevated session.
    await waitNextWindow();
    const elevated = await loginWithSecondFactor(victim.username, totpCode(victim.secret));
    expect(elevated.status).toBe(200);
    victim.cookie = cookieHeaderOf(elevated.cookies);
    await playPasskeyEnrollment(victim.cookie);

    // the victim row version the admin will observe — read it like the FE would
    const rowQ = await pool.query(`SELECT version FROM public.user_profiles WHERE uuid = $1`, [victim.profileUuid]);
    victim.version = Number(rowQ.rows[0]?.version ?? 1);

    // from now on the password login mandates the second factor
    const relogin = await loginUser(victim.username, PASSWORD);
    expect(relogin.body?.mfa_required).toBe(true);
  }, 120000);

  it("leg 2 — admin WITHOUT factors is physically blocked: MFA_NO_FACTORS + step-up gate refuses the reset", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const login = await loginUser(adminPlain.username, PASSWORD);
    expect(login.status).toBe(200);
    expect(login.body?.mfa_required ?? false).toBe(false);
    adminPlain.cookie = cookieHeaderOf(login.cookies);

    // the step-up machinery itself refuses: no factors, no token — forever
    const initiate = await authedPost(adminPlain.cookie, "/api/v1/auth/mfa/step-up/initiate", {
      action: "reset_mfa",
      target_resource: "user_profiles",
    });
    expect(initiate.status).toBeGreaterThanOrEqual(400);
    expect(initiate.body?.internal_code).toBe("MFA_NO_FACTORS");

    // and the endpoint without a token is a hard gate — no token, no reset
    const attempt = await authedPost(
      adminPlain.cookie,
      `/api/v1/auth/users/${victim.profileUuid}/reset-mfa?version=${victim.version}`,
      { reason: RESET_REASON, include_passkeys: true },
    );
    expect(attempt.status).toBe(403);
    expect(attempt.body?.extra?.mfa_step_up_required).toBe(true);
  }, 60000);

  it("leg 3 — admin WITH factors: gate refuses tokenless/reasonless, reset completes with step-up + reason + flag", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    // setup: the admin enrolls their own factor (the P3 contract — admins who
    // operate step-up actions MUST hold MFA themselves)
    const setup = await loginUser(adminMfa.username, PASSWORD);
    expect(setup.status).toBe(200);
    adminMfa.cookie = cookieHeaderOf(setup.cookies);
    const { secret } = await playTotpEnrollment(adminMfa.cookie);
    adminMfa.secret = secret;

    // full-chain login (the enrollment invalidates the pre-enrollment session
    // posture: login again with the second factor)
    await waitNextWindow();
    const full = await loginWithSecondFactor(adminMfa.username, totpCode(adminMfa.secret));
    expect(full.status).toBe(200);
    adminMfa.cookie = cookieHeaderOf(full.cookies);

    // tokenless → the step-up gate
    const tokenless = await authedPost(
      adminMfa.cookie,
      `/api/v1/auth/users/${victim.profileUuid}/reset-mfa?version=${victim.version}`,
      { reason: RESET_REASON, include_passkeys: true },
    );
    expect(tokenless.status).toBe(403);
    expect(tokenless.body?.extra?.mfa_step_up_required).toBe(true);

    // reasonless → validation refuses BEFORE any token is consumed (the
    // operator fixes the input without re-proving the factor)
    const reasonless = await authedPost(
      adminMfa.cookie,
      `/api/v1/auth/users/${victim.profileUuid}/reset-mfa?version=${victim.version}`,
      { include_passkeys: true },
    );
    expect(reasonless.status).toBe(400);

    // step-up ceremony → the single-use action token, then the reset itself.
    // The version rides FRESH — read the row the way the FE would at click
    // time: optimistic locking compares against the CURRENT row, and any
    // write since the list load (login telemetry, enrollment side effects)
    // moves it.
    await waitNextWindow();
    const token = await playStepUp(adminMfa.cookie, adminMfa.secret, "reset_mfa", "user_profiles");
    const freshV = await pool.query(`SELECT version FROM public.user_profiles WHERE uuid = $1`, [victim.profileUuid]);
    victim.version = Number(freshV.rows[0]?.version ?? victim.version);
    const reset = await authedPost(
      adminMfa.cookie,
      `/api/v1/auth/users/${victim.profileUuid}/reset-mfa?version=${victim.version}`,
      { reason: RESET_REASON, include_passkeys: true },
      { "x-mfa-action-authorization": token },
    );
    expect(reset.status).toBe(200);
  }, 180000);

  it("leg 4 — the victim pre-reset session is dead: stolen-session bypass closed", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    expect(victim.cookie).toContain("pb_at=");
    const me = await authedGet(victim.cookie, "/api/v1/auth/me");
    expect(me.status).toBe(401);
  }, 30000);

  it("leg 5 — the MFA_RESET_BY_ADMIN event lands in security_anomalies with actor + reason evidence", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const deadline = Date.now() + 20_000;
    let row: any = null;
    while (Date.now() < deadline) {
      const q = await pool.query(
        `SELECT uuid, anomaly_type, severity, actor, evidence, service_code
           FROM bedivere.security_anomalies
          WHERE anomaly_type = 'MFA_RESET_BY_ADMIN' AND actor = $1
          ORDER BY created_at DESC LIMIT 1`,
        [victim.profileUuid],
      );
      if (q.rows.length > 0) {
        row = q.rows[0];
        break;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    expect(row, "MFA_RESET_BY_ADMIN row never landed in bedivere.security_anomalies").toBeTruthy();
    expect(row.evidence?.reason).toBe(RESET_REASON);
    expect(row.evidence?.include_passkeys).toBe(true);
    expect(typeof row.evidence?.admin_actor).toBe("string");
    expect(row.service_code).toBe("lancelot");
  }, 30000);

  it("leg 6 — login reverts to password-only, /me carries the reenroll flag, the PG mirrors are dead", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const relogin = await loginUser(victim.username, PASSWORD);
    expect(relogin.status).toBe(200);
    expect(relogin.body?.mfa_required ?? false).toBe(false);
    victim.cookie = cookieHeaderOf(relogin.cookies);

    const me = await authedGet(victim.cookie, "/api/v1/auth/me");
    expect(me.status).toBe(200);
    expect(me.body?.has_mfa).toBe(false);
    expect(me.body?.has_passkey).toBe(false);
    expect(me.body?.mfa_reenroll_required).toBe(true);

    // mirrors dead — a surviving mirror row would re-arm has_mfa/has_passkey
    // on a credential that no longer exists in the identity engine
    // mirrors dead — both tables are physical-delete (no tombstone column):
    // zero rows for the user IS the death proof
    const factors = await pool.query(
      `SELECT uuid FROM public.user_mfa_factors WHERE user_profile_uuid = $1`,
      [victim.profileUuid],
    );
    expect(factors.rows.length).toBe(0);
    const passkeys = await pool.query(
      `SELECT uuid FROM public.user_passkeys WHERE user_profile_uuid = $1`,
      [victim.profileUuid],
    );
    expect(passkeys.rows.length).toBe(0);
  }, 60000);

  it("leg 7 — dismiss of the enrollment enforcer is REFUSED while the reenroll flag is up", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const dismiss = await authedPost(victim.cookie, "/api/v1/auth/me/dismiss-auth-method-enforcer", {});
    expect(dismiss.status).toBe(403);
  }, 30000);

  it("leg 8 — re-enrollment on the new phone clears the reenroll flag", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const { secret } = await playTotpEnrollment(victim.cookie);
    victim.secret = secret;

    const me = await authedGet(victim.cookie, "/api/v1/auth/me");
    expect(me.status).toBe(200);
    expect(me.body?.has_mfa).toBe(true);
    expect(me.body?.mfa_reenroll_required).toBe(false);
  }, 120000);

  it("leg 9 — the old phone is dead everywhere: no pre-reset credential survives, old-secret codes never verify", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    // the identity engine carries the NEW totp only — nothing pre-reset survives
    const identityRes = await kratosAdmin(`/identities/${victim.identityId}`);
    expect(identityRes.status).toBe(200);
    const identity = (await identityRes.text().then((t) => extJsonParse(t))) as any;
    const credTypes = Object.keys(identity.credentials ?? {});
    expect(credTypes).toContain("password");
    // measured kratos physics: the webauthn credential CONTAINER is structural
    // in this schema — even a password-only identity carries the key. Death is
    // the empty config: no credential record survives inside it.
    const webauthnCreds = identity.credentials?.webauthn?.config?.credentials ?? [];
    expect(webauthnCreds.length).toBe(0);

    // login mandates the factor again (the new phone); an old-secret code dies
    const relogin = await loginUser(victim.username, PASSWORD);
    expect(relogin.body?.mfa_required).toBe(true);
    const factors = relogin.body?.available_factors ?? [];
    // the OLD phone's code — computed from the real pre-reset secret, in
    // the current window — must die against the NEW enrollment: the factor
    // the victim re-enrolled is a different secret, the stolen phone proves
    // nothing anymore.
    const oldCodeVerify = await fetch(`${BASE_URL}/api/v1/auth/mfa/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: extJsonStringify({
        mfa_challenge_token: relogin.body.mfa_challenge_token,
        factor_id: factors[0]?.factor_id,
        code: totpCode(victim.oldSecret),
      }),
    });
    expect(oldCodeVerify.status).toBeGreaterThanOrEqual(400);

    // and the new phone completes the chain — the journey closes
    await waitNextWindow();
    const full = await loginWithSecondFactor(victim.username, totpCode(victim.secret));
    expect(full.status).toBe(200);
    expect(cookieHeaderOf(full.cookies)).toContain("pb_at=");
  }, 120000);
});
