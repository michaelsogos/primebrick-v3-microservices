/**
 * W3 MFA + passkey resurrection contract — TOTP enrollment and webauthn
 * passkey ceremonies re-pointed on the Ory chain (E4 casdoor retirement).
 * LIVE-STACK spec, same discipline as admin-plane-ory.spec.ts.
 *
 * THE END-USER RESULTS under contract — what a person experiences:
 *
 *  1. fixture + baseline password login — scaffolding sanity.
 *  2. TOTP ENROLLMENT full circle — the user re-verifies their password,
 *     receives secret+QR+recovery codes, confirms with a valid code; from
 *     that moment the password login answers mfa_required and completes
 *     only after the second factor. End state: full session.
 *  3. PASSKEY ENROLLMENT — the user re-verifies their password, completes
 *     the creation ceremony; the credential appears in their list.
 *  4. PASSKEY SIGNIN — username + passkey ceremony logs the user in:
 *     cookies minted, /auth/me answers 200.
 *  5. PASSKEY DELETION — the deleted passkey can no longer sign in.
 *  6. TOTP FACTOR REMOVAL — login reverts to password-only.
 *  7. ANTI-ORACLE — signin/begin for an unknown user answers a well-formed
 *     ceremony indistinguishable from a real one (R18 continuity).
 *
 * DOCUMENTED SEAMS (honest harness, no product backdoors):
 *  - the browser ceremony is played by a software authenticator (CBOR/ES256,
 *    transplanted byte-faithful from scripts/ory-iam-probe/measure-webauthn
 *    -passthrough.mjs — the same object shape navigator.credentials produces,
 *    signed by a real P-256 key the spec generates per ceremony).
 *  - the TOTP code is computed offline from the emitted secret (HMAC-SHA1,
 *    RFC 6238) — exactly what the user's authenticator app would compute.
 *  - enrollment re-verifies the current password: the kratos settings flow
 *    is mechanically session-bound and retaining kratos sessions server-side
 *    would survive the ratifica-A revocation by construction — re-verification
 *    is the forced and security-positive shape (census-closure W3).
 *
 * Non-destructive doctrine: RUN-unique artifacts, teardown deletes kratos
 * identities + rows created by this run; the platform admin row untouched.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { newUuidV7 } from "@primebrick/dal-pg";
import { createHash, createHmac, generateKeyPairSync, randomBytes, sign as cryptoSign } from "node:crypto";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:5173";
const KRATOS_ADMIN = process.env.SPEC_KRATOS_ADMIN ?? "http://localhost:4434";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const RUN = Date.now().toString(36);

let serverReachable = false;
let org = "";

const createdIdentityIds: string[] = [];
const createdProfileUuids: string[] = [];

// ─── software authenticator (probe-transplanted, byte-faithful) ─────────────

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
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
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
    credId,
    privateKey,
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

function getAssertion(cred: ReturnType<typeof makeCredential>, challengeB64: string, rpId: string, origin: string) {
  const rpHash = createHash("sha256").update(rpId).digest();
  const authData = Buffer.concat([rpHash, Buffer.from([0x01]), Buffer.alloc(4)]);
  const clientDataJSON = extJsonStringify({ type: "webauthn.get", challenge: challengeB64, origin, crossOrigin: false });
  const clientHash = createHash("sha256").update(clientDataJSON).digest();
  const signature = cryptoSign("sha256", Buffer.concat([authData, clientHash]), { key: cred.privateKey, dsaEncoding: "der" });
  return {
    id: (cred.response as { id: string }).id,
    rawId: (cred.response as { rawId: string }).rawId,
    type: "public-key",
    response: {
      authenticatorData: b64u(authData),
      clientDataJSON: b64u(Buffer.from(clientDataJSON)),
      signature: b64u(signature),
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

// ─── shared harness ──────────────────────────────────────────────────────────

async function kratosAdmin(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${KRATOS_ADMIN}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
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
     VALUES ($1,$2,$3,$4,$5,$6,'#4f46e5','TU',false,true,true,$7::jsonb,NOW(),NOW(),'w3-spec',NOW(),'w3-spec',1,true,true)`,
    [profileUuid, identityId, `${username}@e2e.local`, username, org, username, roles],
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

async function authedPost(cookieHeader: string, path: string, body: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: cookieHeader },
    body: extJsonStringify(body ?? {}),
  });
  return { status: res.status, body: await res.text().then((t) => extJsonParse(t)).catch(() => null) };
}

async function authedGet(cookieHeader: string, path: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`${BASE_URL}${path}`, { headers: { cookie: cookieHeader } });
  return { status: res.status, body: await res.text().then((t) => extJsonParse(t)).catch(() => null) };
}

async function authedDelete(cookieHeader: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "DELETE",
    headers: { cookie: cookieHeader, "content-type": "application/json" },
    body: body === undefined ? undefined : extJsonStringify(body),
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

// ─── the contract ────────────────────────────────────────────────────────────

const PASSWORD = "W3-Probe-Password-123!";

describe("W3 mfa+passkey resurrection on the ory chain", () => {
  it("leg 1 — fixture user + baseline password login", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const username = `w3base${RUN}`;
    await createFixtureUser(username, PASSWORD);
    const login = await loginUser(username, PASSWORD);
    expect(login.status).toBe(200);
    expect(cookieHeaderOf(login.cookies)).toContain("pb_at=");
  });

  it("leg 2 — TOTP enrollment full circle: re-verify, enroll, login mandates the factor, verify completes", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const username = `w3totp${RUN}`;
    await createFixtureUser(username, PASSWORD);
    const login = await loginUser(username, PASSWORD);
    expect(login.status).toBe(200);
    const cookie = cookieHeaderOf(login.cookies);

    // enroll begin WITHOUT the current password must be refused (re-verification contract)
    const noPw = await authedPost(cookie, "/api/v1/auth/mfa/enroll/begin", {});
    expect(noPw.status).toBeGreaterThanOrEqual(400);

    // enroll begin WITH the current password → the enrollment surface
    const begin = await authedPost(cookie, "/api/v1/auth/mfa/enroll/begin", { current_password: PASSWORD });
    expect(begin.status).toBe(200);
    expect(typeof begin.body?.enrollment_token).toBe("string");
    expect(typeof begin.body?.secret).toBe("string");
    expect(begin.body.secret.length).toBeGreaterThanOrEqual(16);
    expect(typeof begin.body?.qr_image_data_uri).toBe("string");
    expect(begin.body.qr_image_data_uri.startsWith("data:image/")).toBe(true);
    expect(Array.isArray(begin.body?.recovery_codes)).toBe(true);
    expect(begin.body.recovery_codes.length).toBeGreaterThan(0);

    // finish with a WRONG code → refused, factor not enabled
    const wrongFinish = await authedPost(cookie, "/api/v1/auth/mfa/enroll/finish", {
      enrollment_token: begin.body.enrollment_token,
      passcode: "000000",
      recovery_echo: begin.body.recovery_codes[0],
    });
    expect(wrongFinish.status).toBeGreaterThanOrEqual(400);

    // finish with the correct code → enrolled
    const code = totpCode(begin.body.secret);
    const finish = await authedPost(cookie, "/api/v1/auth/mfa/enroll/finish", {
      enrollment_token: begin.body.enrollment_token,
      passcode: code,
      recovery_echo: begin.body.recovery_codes[0],
    });
    expect(finish.status).toBe(200);

    // from now on the password login mandates the second factor
    const relogin = await loginUser(username, PASSWORD);
    expect(relogin.body?.mfa_required).toBe(true);
    expect(typeof relogin.body?.mfa_challenge_token).toBe("string");

    // the second factor completes the login — factor_id is the factor uuid
    // from available_factors, the code rides the `code` field (wire truth).
    const factors = relogin.body?.available_factors ?? [];
    expect(factors.length).toBeGreaterThanOrEqual(1);
    const verifyCode = totpCode(begin.body.secret);
    const verify = await authedPost("", "/api/v1/auth/mfa/verify", {
      mfa_challenge_token: relogin.body.mfa_challenge_token,
      factor_id: factors[0].factor_id,
      code: verifyCode,
    });
    expect(verify.status).toBe(200);
  });

  it("leg 3 — passkey enrollment: re-verify, ceremony, credential listed", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const username = `w3passenr${RUN}`;
    await createFixtureUser(username, PASSWORD);
    const login = await loginUser(username, PASSWORD);
    expect(login.status).toBe(200);
    const cookie = cookieHeaderOf(login.cookies);

    const noPw = await authedPost(cookie, "/api/v1/auth/webauthn/signup/begin", {});
    expect(noPw.status).toBeGreaterThanOrEqual(400);

    const begin = await authedPost(cookie, "/api/v1/auth/webauthn/signup/begin", { current_password: PASSWORD });
    expect(begin.status).toBe(200);
    expect(typeof begin.body?.nonce).toBe("string");
    const publicKey = begin.body?.options?.publicKey;
    expect(publicKey).toBeTruthy();
    expect(typeof publicKey.challenge).toBe("string");
    expect(typeof publicKey.rp?.id).toBe("string");

    const cred = makeCredential(publicKey.challenge, publicKey.rp.id, "http://localhost:5173");
    const finish = await authedPost(cookie, "/api/v1/auth/webauthn/signup/finish", {
      nonce: begin.body.nonce,
      credential: cred.response,
    });
    expect(finish.status).toBe(200);

    const list = await authedGet(cookie, "/api/v1/auth/webauthn/credentials");
    expect(list.status).toBe(200);
    const rows = Array.isArray(list.body) ? list.body : (list.body?.credentials ?? list.body?.data ?? []);
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });

  it("leg 4 — passkey signin: username + ceremony mints a working session", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const username = `w3passsign${RUN}`;
    await createFixtureUser(username, PASSWORD);
    const login = await loginUser(username, PASSWORD);
    const cookie = cookieHeaderOf(login.cookies);

    // enroll first (setup for the signin under test)
    const begin = await authedPost(cookie, "/api/v1/auth/webauthn/signup/begin", { current_password: PASSWORD });
    expect(begin.status).toBe(200);
    const publicKey = begin.body?.options?.publicKey;
    const cred = makeCredential(publicKey.challenge, publicKey.rp.id, "http://localhost:5173");
    const finish = await authedPost(cookie, "/api/v1/auth/webauthn/signup/finish", {
      nonce: begin.body.nonce,
      credential: cred.response,
    });
    expect(finish.status).toBe(200);

    // THE END-USER RESULT: passkey signin
    const signBegin = await authedPost("", "/api/v1/auth/webauthn/signin/begin", { username });
    expect(signBegin.status).toBe(200);
    expect(typeof signBegin.body?.nonce).toBe("string");
    const reqKey = signBegin.body?.options?.publicKey;
    expect(reqKey).toBeTruthy();
    expect(typeof reqKey.challenge).toBe("string");

    const assertion = getAssertion(cred, reqKey.challenge, reqKey.rpId ?? publicKey.rp.id, "http://localhost:5173");
    const res = await fetch(`${BASE_URL}/api/v1/auth/webauthn/signin/finish`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: extJsonStringify({ nonce: signBegin.body.nonce, credential: assertion }),
    });
    expect(res.status).toBe(200);
    const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    const sessionCookie = cookieHeaderOf(cookies);
    expect(sessionCookie).toContain("pb_at=");
    const me = await authedGet(sessionCookie, "/api/v1/auth/me");
    expect(me.status).toBe(200);
  });

  it("leg 5 — passkey deletion: the deleted credential can no longer sign in", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const username = `w3passdel${RUN}`;
    await createFixtureUser(username, PASSWORD);
    const login = await loginUser(username, PASSWORD);
    const cookie = cookieHeaderOf(login.cookies);

    const begin = await authedPost(cookie, "/api/v1/auth/webauthn/signup/begin", { current_password: PASSWORD });
    const publicKey = begin.body?.options?.publicKey;
    const cred = makeCredential(publicKey.challenge, publicKey.rp.id, "http://localhost:5173");
    await authedPost(cookie, "/api/v1/auth/webauthn/signup/finish", { nonce: begin.body.nonce, credential: cred.response });

    const list = await authedGet(cookie, "/api/v1/auth/webauthn/credentials");
    const rows = Array.isArray(list.body) ? list.body : (list.body?.credentials ?? list.body?.data ?? []);
    expect(rows.length).toBeGreaterThanOrEqual(1);
    const credId = rows[0].id ?? rows[0].uuid;

    const del = await authedDelete(cookie, `/api/v1/auth/webauthn/credentials/${credId}`, { current_password: PASSWORD });
    expect(del.status).toBeLessThan(300);

    // signin with the deleted credential must fail
    const signBegin = await authedPost("", "/api/v1/auth/webauthn/signin/begin", { username });
    const reqKey = signBegin.body?.options?.publicKey;
    const assertion = getAssertion(cred, reqKey.challenge, reqKey.rpId ?? publicKey.rp.id, "http://localhost:5173");
    const res = await fetch(`${BASE_URL}/api/v1/auth/webauthn/signin/finish`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: extJsonStringify({ nonce: signBegin.body.nonce, credential: assertion }),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("leg 6 — TOTP factor removal restores password-only login", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const username = `w3totpdel${RUN}`;
    await createFixtureUser(username, PASSWORD);
    const login = await loginUser(username, PASSWORD);
    const cookie = cookieHeaderOf(login.cookies);

    const begin = await authedPost(cookie, "/api/v1/auth/mfa/enroll/begin", { current_password: PASSWORD });
    const code = totpCode(begin.body.secret);
    const finish = await authedPost(cookie, "/api/v1/auth/mfa/enroll/finish", {
      enrollment_token: begin.body.enrollment_token,
      passcode: code,
      recovery_echo: begin.body.recovery_codes[0],
    });
    expect(finish.status).toBe(200);

    const factors = await authedGet(cookie, "/api/v1/auth/mfa/factors");
    expect(factors.status).toBe(200);
    const rows = Array.isArray(factors.body) ? factors.body : (factors.body?.factors ?? factors.body?.data ?? []);
    expect(rows.length).toBeGreaterThanOrEqual(1);
    const factorId = rows[0].uuid ?? rows[0].id;

    // ratifica A — removal requires the factor proof too: the password AND
    // a valid second-factor code (recovery codes are the lost-device path).
    const delProof = totpCode(begin.body.secret);
    const del = await authedDelete(cookie, `/api/v1/auth/mfa/factors/${factorId}`, { current_password: PASSWORD, passcode: delProof });
    expect(del.status).toBeLessThan(300);

    const relogin = await loginUser(username, PASSWORD);
    expect(relogin.status).toBe(200);
    expect(relogin.body?.mfa_required).toBeFalsy();
  });

  it("leg 7 — anti-oracle: signin/begin for an unknown user is indistinguishable", async (ctx) => {
    if (!serverReachable) return ctx.skip();
    const begin = await authedPost("", "/api/v1/auth/webauthn/signin/begin", { username: `ghost${RUN}` });
    expect(begin.status).toBe(200);
    expect(typeof begin.body?.nonce).toBe("string");
    expect(begin.body?.options?.publicKey?.challenge).toBeTruthy();
  });
});
