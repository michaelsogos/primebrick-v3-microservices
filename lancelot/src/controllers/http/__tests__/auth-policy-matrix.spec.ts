/**
 * W3.5-B — auth policy matrix contract (mfa_policy / passkey_policy).
 * LIVE-STACK spec, same discipline as mfa-custody-stepup.spec.ts.
 *
 * THE END-USER RESULTS under contract — what changes for people when the
 * admin moves the org security posture:
 *
 *  1. MIGRATION STATE — after the wave migration the config surface carries
 *     the two policy rows (badge-typed, off/optional/required) derived from
 *     the legacy booleans, and the legacy rows are GONE: the org never runs
 *     two overlapping security config systems.
 *  2. PUBLIC CONFIG SHAPE — the unauthenticated client bootstrap endpoint
 *     tells the FE which methods exist and which are mandatory, as policy
 *     strings — never the legacy booleans anymore.
 *  3. DISMISS MATRIX — "don't ask me again" is a privilege of optional
 *     posture: with every policy optional the user can dismiss the enforcer
 *     (200); the moment the admin makes MFA required, the same dismissal is
 *     REFUSED server-side (403) for a user who lacks the factor — the
 *     enforcement is not a UI suggestion, it is a server verdict.
 *  4. OFF KILLS ENROLLMENT — with mfa_policy=off the TOTP enrollment
 *     endpoint refuses: the method does not exist in this deployment.
 *  5. OFF MAKES MFA INERT AT LOGIN — a user who ENROLLED a TOTP factor
 *     while the posture was optional logs in with password alone once the
 *     admin turns the policy off: no mfa_required challenge is issued.
 *     (Inherited enable_mfa=false legacy semantics — off means inert.)
 *
 * SERIALIZATION + RESTORE discipline: the config surface is global mutable
 * state — this spec acquires the live-stack lock for the whole file, snaps
 * the original rows in beforeAll and restores them verbatim in afterAll
 * (even on failure): the fleet must find its posture untouched.
 *
 * DOCUMENTED SEAMS: config writes ride the entity CRUD endpoint with an
 * admin fixture actor — the same door the settings UI uses — and the spec
 * polls the public config endpoint until the broadcast-driven reload
 * propagates (bounded), never assuming instantaneous consistency.
 *
 * Non-destructive doctrine: RUN-unique fixture users, teardown deletes
 * kratos identities + profile rows created by this run; config rows are
 * never created/deleted — only value-mutated and restored.
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { newUuidV7 } from "@primebrick/dal-pg";
import { createHmac } from "node:crypto";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";
import { acquireLiveStackLock, releaseLiveStackLock } from "./live-stack-lock.js";

const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:5173";
const KRATOS_ADMIN = process.env.SPEC_KRATOS_ADMIN ?? "http://localhost:4434";
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const RUN = Date.now().toString(36);
let serverReachable = false;
let org = "";
const createdIdentityIds: string[] = [];
const createdProfileUuids: string[] = [];
const PASSWORD = "W35B-Policy-Password-123!";

// ─── config snapshot/restore state ──────────────────────────────────────────
interface ConfigRowSnap {
  uuid: string;
  key: string;
  value: string;
}
let policyRowsBefore: ConfigRowSnap[] = [];
let redisClient: { sendCommand: (args: string[]) => Promise<unknown> } | null = null;
let lockOwner: string | null = null;

// ─── offline TOTP (RFC 6238) — needed to COMPLETE enrollment in leg 5 ───────
function base32Decode(input: string): Buffer {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = input.replace(/=+$/, "").toUpperCase();
  let bits = 0;
  let value = 0;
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
  const step = Math.floor(whenMs / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code =
    ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(code % 1_000_000).padStart(6, "0");
}

// ─── wire helpers ────────────────────────────────────────────────────────────
async function kratosAdmin(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${KRATOS_ADMIN}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
  });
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
  return Object.entries(parseSetCookies(cookies))
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

async function createFixtureUser(
  username: string,
  opts: { admin?: boolean } = {},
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
      credentials: { password: { config: { password: PASSWORD } } },
    }),
  });
  if (createRes.status !== 201) throw new Error(`fixture kratos creation failed: ${createRes.status}`);
  const identityId = ((await createRes.text().then((t) => extJsonParse(t))) as { id: string }).id;
  createdIdentityIds.push(identityId);

  const profileUuid = newUuidV7();
  // Admin-ness flows through the role mapping, never the idp_is_admin column:
  // the probe admin carries the real `administrators` role (canonical precedent
  // machine-identity.spec.ts:170); plain users carry a non-admin test role.
  const roles = extJsonStringify(
    opts.admin === true
      ? [{ name: "administrators", display_name: "Administrators", owner: org }]
      : [{ name: "test-role", display_name: "test-role", owner: org }],
  );
  await pool.query(
    `INSERT INTO public.user_profiles
       (uuid, idp_code, email, display_name, idp_org, idp_username, avatar_color, avatar_initials,
        idp_is_admin, idp_is_verified, idp_email_verified, roles, last_synced_at,
        created_at, created_by, updated_at, updated_by, version,
        auth_method_enforcer_dismissed, onboarding_completed)
     VALUES ($1,$2,$3,$4,$5,$6,'#4f46e5','TU',$8,true,true,$7::jsonb,NOW(),NOW(),'w35b-spec',NOW(),'w35b-spec',1,false,true)`,
    [profileUuid, identityId, `${username}@e2e.local`, username, org, username, roles, opts.admin === true],
  );
  createdProfileUuids.push(profileUuid);
  return { identityId, profileUuid };
}

async function loginUser(
  username: string,
): Promise<{ status: number; cookies: string[]; body: Record<string, unknown> | null }> {
  // Users type the BARE username — the composite {org}:{username} lives only in
  // the kratos login_id trait; org resolution is the orchestrator's job
  // (canonical shape measured in login-ory-chain.spec.ts).
  const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: extJsonStringify({ username, password: PASSWORD }),
  });
  const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  const body = await res
    .text()
    .then((t) => extJsonParse(t))
    .catch(() => null);
  return { status: res.status, cookies, body: body as Record<string, unknown> | null };
}

// ─── config mutation helpers (entity door + propagation poll) ───────────────
async function publicConfig(): Promise<Record<string, unknown>> {
  const res = await fetch(`${BASE_URL}/api/v1/auth/config`);
  return (await res.text().then((t) => extJsonParse(t))) as Record<string, unknown>;
}

async function setPolicyValue(
  adminCookies: string,
  key: "mfa_policy" | "passkey_policy",
  value: string,
): Promise<void> {
  const row = await pool.query(`SELECT uuid, version FROM system.config_entries WHERE key = $1 AND deleted_at IS NULL`, [
    key,
  ]);
  if (row.rows.length !== 1) throw new Error(`config row ${key} not found — migration not applied?`);
  // entity door contract: fields wrapped in `entity`, optimistic-lock version
  // mandatory (canonical precedent machine-identity.spec.ts:384).
  const res = await fetch(`${BASE_URL}/api/v1/entities/config_entry/${row.rows[0].uuid}`, {
    method: "PUT",
    headers: { "content-type": "application/json", cookie: adminCookies },
    body: extJsonStringify({ entity: { value, version: Number(row.rows[0].version) } }),
  });
  if (!res.ok) throw new Error(`config write ${key}=${value} failed: ${res.status} ${await res.text()}`);
  // Poll the public endpoint until the broadcast-driven reload propagates.
  const deadline = Date.now() + 10_000;
  for (;;) {
    const pub = await publicConfig();
    if (pub[key] === value) return;
    if (Date.now() > deadline)
      throw new Error(`config propagation timeout for ${key}=${value} — last seen: ${String(pub[key])}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function restoreConfig(adminCookies: string): Promise<void> {
  for (const snap of policyRowsBefore) {
    try {
      // re-read the live version — the spec's own mutations bumped it
      const cur = await pool.query(`SELECT version FROM system.config_entries WHERE uuid = $1`, [snap.uuid]);
      await fetch(`${BASE_URL}/api/v1/entities/config_entry/${snap.uuid}`, {
        method: "PUT",
        headers: { "content-type": "application/json", cookie: adminCookies },
        body: extJsonStringify({ entity: { value: snap.value, version: Number(cur.rows[0]?.version ?? 1) } }),
      });
    } catch {
      /* best effort — direct PG fallback below */
    }
    await pool.query(`UPDATE system.config_entries SET value = $2 WHERE uuid = $1`, [snap.uuid, snap.value]);
  }
}

let adminCookieHeader = "";
let userCookieHeader = "";
let userUuidNoMfa = "";

beforeAll(async () => {
  // Anti-vacuity gate (MACHINERY §7): the lane brick boots through the
  // virtiofs re-read wall — minutes of silence before the listener exists.
  // A one-shot probe at t=0 vacuates the whole file (tests pass in
  // milliseconds having asserted nothing). Poll bounded: the boot wall is
  // an environmental property, never a reason to certify emptiness.
  const bootDeadline = Date.now() + 300_000;
  for (;;) {
    const ping = await fetch(`${BASE_URL}/api/v1/auth/config`).catch(() => null);
    if (ping !== null && ping.ok) {
      serverReachable = true;
      break;
    }
    if (Date.now() > bootDeadline) break;
    await new Promise((r) => setTimeout(r, 2_000));
  }
  if (!serverReachable) return;

  // fixture org: the same idp_org the dev admin row carries — guaranteed real,
  // never hardcoded, never invented (zero-assumption doctrine; an invented org
  // fails login resolution silently → empty cookies → vacuous skips downstream).
  const orgRow = await pool.query(`SELECT idp_org FROM public.user_profiles WHERE idp_username = 'admin' LIMIT 1`);
  org = orgRow.rows[0]?.idp_org ?? "";
  if (!org) throw new Error("fixture org unresolvable — admin row carries no idp_org");

  // Config mutations are global — serialize against every other flood spec.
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

  // Snapshot the policy rows for verbatim restore.
  const snap = await pool.query(
    `SELECT uuid, key, value FROM system.config_entries WHERE key IN ('mfa_policy', 'passkey_policy') AND deleted_at IS NULL`,
  );
  policyRowsBefore = snap.rows as ConfigRowSnap[];

  // Fixture actors: one admin (config writes), one plain user (dismiss matrix),
  // one user who will ENROLL totp for the off-inert login leg.
  // ANTI-VACUITY hard gates: a fixture whose login fails must THROW here —
  // never degrade to empty cookies that silently skip every assertion leg.
  await createFixtureUser(`admin${RUN.slice(-4)}`, { admin: true });
  const loginAdmin = await loginUser(`admin${RUN.slice(-4)}`);
  if (loginAdmin.status !== 200 || loginAdmin.cookies.length === 0)
    throw new Error(`fixture admin login failed: status ${loginAdmin.status}, ${loginAdmin.cookies.length} cookies`);
  adminCookieHeader = cookieHeaderOf(loginAdmin.cookies);
  if (!adminCookieHeader) throw new Error("fixture admin login produced no cookie header");

  await createFixtureUser(`plain${RUN.slice(-4)}`);
  userUuidNoMfa = createdProfileUuids[createdProfileUuids.length - 1];
  const loginPlain = await loginUser(`plain${RUN.slice(-4)}`);
  if (loginPlain.status !== 200 || loginPlain.cookies.length === 0)
    throw new Error(`fixture plain login failed: status ${loginPlain.status}, ${loginPlain.cookies.length} cookies`);
  userCookieHeader = cookieHeaderOf(loginPlain.cookies);
  if (!userCookieHeader) throw new Error("fixture plain login produced no cookie header");

  await createFixtureUser(`enrolled${RUN.slice(-4)}`);
}, 420_000);

afterAll(async () => {
  if (serverReachable) {
    if (adminCookieHeader) await restoreConfig(adminCookieHeader);
    for (const id of createdIdentityIds) await kratosAdmin(`/identities/${id}`, { method: "DELETE" }).catch(() => undefined);
    for (const u of createdProfileUuids) {
      await pool.query(`DELETE FROM public.user_mfa_factors WHERE user_profile_uuid = $1`, [u]).catch(() => undefined);
      await pool.query(`DELETE FROM public.user_profiles WHERE uuid = $1`, [u]).catch(() => undefined);
    }
    if (redisClient) {
      await releaseLiveStackLock(redisClient, lockOwner);
      await (redisClient as unknown as { quit: () => Promise<void> }).quit().catch(() => undefined);
    }
  }
  await pool.end();
}, 60_000);

describe("W3.5-B auth policy matrix", () => {
  it("1. migration state — policy rows exist derived, legacy booleans gone", async () => {
    if (!serverReachable) return;
    const rows = await pool.query(
      `SELECT key, value, type FROM system.config_entries WHERE key IN ('mfa_policy', 'passkey_policy', 'enable_mfa', 'enable_webauthn', 'passkey_required') AND deleted_at IS NULL ORDER BY key`,
    );
    const byKey = Object.fromEntries(rows.rows.map((r) => [r.key, r]));
    expect(byKey.mfa_policy, "mfa_policy row must exist post-migration").toBeDefined();
    expect(byKey.passkey_policy, "passkey_policy row must exist post-migration").toBeDefined();
    // badge type — the canonical inline-enum machinery (password_policy precedent)
    expect(byKey.mfa_policy.type).toBe("badge");
    expect(byKey.passkey_policy.type).toBe("badge");
    // derivation constrained to the closed vocabulary
    expect(["off", "optional", "required"]).toContain(byKey.mfa_policy.value);
    expect(["off", "optional", "required"]).toContain(byKey.passkey_policy.value);
    // legacy rows dead — never two overlapping systems
    expect(byKey.enable_mfa, "legacy enable_mfa must be gone").toBeUndefined();
    expect(byKey.enable_webauthn, "legacy enable_webauthn must be gone").toBeUndefined();
    expect(byKey.passkey_required, "legacy passkey_required must be gone").toBeUndefined();
  });

  it("2. public config shape — policies on the wire, legacy booleans absent", async () => {
    if (!serverReachable) return;
    const pub = await publicConfig();
    expect(typeof pub.mfa_policy, "mfa_policy must be on the public wire as a string").toBe("string");
    expect(typeof pub.passkey_policy, "passkey_policy must be on the public wire as a string").toBe("string");
    expect("enable_mfa" in pub, "legacy enable_mfa must not be on the wire").toBe(false);
    expect("passkey_required" in pub, "legacy passkey_required must not be on the wire").toBe(false);
    expect("enable_webauthn" in pub, "legacy enable_webauthn must not be on the wire").toBe(false);
  });

  it("3. dismiss matrix — optional allows, required refuses server-side", async () => {
    if (!serverReachable || !adminCookieHeader || !userCookieHeader) return;

    // optional posture: dismissal succeeds
    await setPolicyValue(adminCookieHeader, "mfa_policy", "optional");
    const resOptional = await fetch(`${BASE_URL}/api/v1/auth/me/dismiss-auth-method-enforcer`, {
      method: "POST",
      headers: { cookie: userCookieHeader },
    });
    expect(resOptional.status, "optional posture must allow dismissal").toBe(200);
    // reset the dismissal for the next leg
    await pool.query(`UPDATE public.user_profiles SET auth_method_enforcer_dismissed = false WHERE uuid = $1`, [
      userUuidNoMfa,
    ]);

    // required posture + user lacks MFA: dismissal REFUSED server-side
    await setPolicyValue(adminCookieHeader, "mfa_policy", "required");
    const resRequired = await fetch(`${BASE_URL}/api/v1/auth/me/dismiss-auth-method-enforcer`, {
      method: "POST",
      headers: { cookie: userCookieHeader },
    });
    expect(resRequired.status, "required posture must refuse dismissal for a user without the factor").toBe(403);
    const body = (await resRequired.text().then((t) => extJsonParse(t))) as Record<string, unknown>;
    expect(String(body.type ?? ""), "the refusal must be a typed MFA-enforcement error").toContain("mfa");
  }, 60_000);

  it("4. mfa_policy=off kills enrollment", async () => {
    if (!serverReachable || !adminCookieHeader || !userCookieHeader) return;
    await setPolicyValue(adminCookieHeader, "mfa_policy", "off");
    const res = await fetch(`${BASE_URL}/api/v1/auth/mfa/enroll/begin`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: userCookieHeader },
      body: extJsonStringify({ current_password: PASSWORD }),
    });
    expect([400, 403, 503].includes(res.status), `off posture must refuse enrollment (got ${res.status})`).toBe(true);
  }, 60_000);

  it("5. mfa_policy=off makes enrolled MFA inert at login", async () => {
    if (!serverReachable || !adminCookieHeader) return;
    const username = `enrolled${RUN.slice(-4)}`;

    // phase A — optional posture: enroll a TOTP factor for the fixture user
    await setPolicyValue(adminCookieHeader, "mfa_policy", "optional");
    const loginA = await loginUser(username);
    expect(loginA.status).toBe(200);
    const cookiesA = cookieHeaderOf(loginA.cookies);

    const begin = await fetch(`${BASE_URL}/api/v1/auth/mfa/enroll/begin`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: cookiesA },
      body: extJsonStringify({ current_password: PASSWORD }),
    });
    expect(begin.status, "enrollment begin must succeed in optional posture").toBe(200);
    const beginBody = (await begin.text().then((t) => extJsonParse(t))) as Record<string, unknown>;
    const secret = String((beginBody as { secret?: string }).secret ?? "");
    expect(secret.length, "enrollment must emit the totp secret").toBeGreaterThan(10);
    const recoveryCodes = (beginBody as { recovery_codes?: string[] }).recovery_codes ?? [];
    expect(recoveryCodes.length, "enrollment must emit recovery codes").toBeGreaterThan(0);

    // complete the enrollment — ceremony finish shape per W3 contract
    // (passcode + recovery_echo verbatim from mfa-passkey-ory.spec.ts)
    const code = totpCode(secret);
    const finish = await fetch(`${BASE_URL}/api/v1/auth/mfa/enroll/finish`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: cookiesA },
      body: extJsonStringify({
        enrollment_token: (beginBody as { enrollment_token?: string }).enrollment_token,
        passcode: code,
        recovery_echo: recoveryCodes[0],
      }),
    });
    expect(finish.status, `enrollment finish must succeed (got ${finish.status})`).toBe(200);

    // phase B — control measurement: while optional, the login REQUIRES the
    // factor (canonical wire truth: mfa_required + mfa_challenge_token)
    const loginOptional = await loginUser(username);
    expect(loginOptional.body?.mfa_required, "optional posture with enrolled factor must challenge at login").toBe(
      true,
    );
    expect(typeof loginOptional.body?.mfa_challenge_token, "the challenge must carry its token").toBe("string");

    // phase C — off posture: the SAME user logs in with password alone
    await setPolicyValue(adminCookieHeader, "mfa_policy", "off");
    const loginOff = await loginUser(username);
    expect(loginOff.status, "off posture must let the enrolled user in with password alone").toBe(200);
    const offBody = loginOff.body ?? {};
    expect(offBody.mfa_required === true || "mfa_challenge" in offBody, "no mfa challenge may be issued when off").toBe(
      false,
    );
  }, 60_000);
});
