/**
 * W2 admin-plane migration contract — user lifecycle + password flows +
 * invitation end-to-end on the Ory chain (E4 casdoor retirement).
 * LIVE-STACK spec, same discipline as user-provisioning-ory.spec.ts.
 *
 * THE END-USER RESULTS under contract — what a person experiences:
 *
 *  1. fixture admin login — scaffolding sanity.
 *  2. SUSPEND — the admin suspends a user: the user CANNOT log in anymore,
 *     the session they held dies (401), the kratos identity carries
 *     state=inactive.
 *  3. REACTIVATE — the user logs in again with the SAME password.
 *  4. DELETE+RESTORE — soft-delete locks the user out; restore brings them
 *     back WITH THE SAME PASSWORD (the restore contract).
 *  5. SELF-SERVICE password change — wrong current password is rejected
 *     (WRONG_PASSWORD); the correct change makes the OLD password die at
 *     login and the NEW one work; pre-change sessions die (ratifica utente
 *     A 2026-12-30).
 *  6. ADMIN password reset — same contract: old dies, new works, sessions die.
 *  7. INVITATION end-to-end — admin creates a user with invitation; the
 *     invitee completes onboarding and logs in with the password THEY chose.
 *  8. PROFILE UPDATE — admin edits email: the kratos traits carry it
 *     (recovery depends on it); roles written by the admin ride the row in
 *     the object shape the login consumes, never the fossil string-array.
 *  9. ORG/ROLE admin plane — organization and role CRUD succeed on the
 *     local-pure plane (proof they never needed casdoor lands in W5 when
 *     casdoor physically dies; here the contract is: no error, correct rows).
 *
 * DOCUMENTED SEAMS (honest harness, no product backdoors):
 *  - the invitation token is high-entropy and travels ONLY inside the mail
 *    body: the spec plants sha256(known-token) over the row's token_hash —
 *    the verification path (hash comparison, expiry, status machine, OTP)
 *    is exercised in full; the mail content itself is herald's territory.
 *  - the OTP is a 6-digit code hashed UNSALTED sha256 (invitation.service.ts
 *    :321): the spec inverts the row hash offline by enumeration — exactly
 *    what reading the mail would yield, zero product surface skipped.
 *
 * Non-destructive doctrine: RUN-unique artifacts, teardown deletes kratos
 * identities + rows created by this run; the platform admin row untouched.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { newUuidV7 } from "@primebrick/dal-pg";
import { createHash } from "node:crypto";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:3001";
const KRATOS_ADMIN = process.env.SPEC_KRATOS_ADMIN ?? "http://localhost:4434";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const RUN = Date.now().toString(36);

let serverReachable = false;
let adminCookieHeader = "";
let org = "";

const createdIdentityIds: string[] = [];
const createdProfileUuids: string[] = [];
const createdOrgUuids: string[] = [];

function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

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
     VALUES ($1,$2,$3,$4,$5,$6,'#4f46e5','TU',false,true,true,$7::jsonb,NOW(),NOW(),'w2-spec',NOW(),'w2-spec',1,true,true)`,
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

async function loginUser(username: string, password: string): Promise<{ status: number; cookies: string[]; body: unknown }> {
  const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: extJsonStringify({ username, password }),
  });
  const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  const body = await res.text().then((t) => extJsonParse(t)).catch(() => null);
  return { status: res.status, cookies, body };
}

async function meWithCookieHeader(cookieHeader: string): Promise<number> {
  const res = await fetch(`${BASE_URL}/api/v1/auth/me`, { headers: { cookie: cookieHeader } });
  return res.status;
}

async function adminPost(path: string, body: unknown): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: adminCookieHeader },
    body: extJsonStringify(body ?? {}),
  });
  return { status: res.status, body: await res.text().then((t) => extJsonParse(t)).catch(() => null) };
}

/** Invert the unsalted sha256 of a 6-digit OTP by enumeration — the offline
 *  equivalent of reading the mail. Worst case ~10^6 hashes, sub-second in bun. */
function invertOtpHash(hash: string): string | null {
  for (let i = 100000; i <= 999999; i++) {
    const candidate = String(i);
    if (sha256Hex(candidate) === hash) return candidate;
  }
  return null;
}

async function versionOf(uuid: string): Promise<number> {
  const res = await fetch(`${BASE_URL}/api/v1/entities/user_profile/${uuid}`, {
    headers: { cookie: adminCookieHeader },
  });
  if (!res.ok) throw new Error(`version lookup failed ${res.status}`);
  const body = (await res.text().then((t) => extJsonParse(t))) as { version?: number | string };
  return Number(body.version);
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
  org = orgRow.rows[0]?.idp_org ?? "";

  const adminLogin = await loginUser("admin", "admin");
  if (adminLogin.status === 200) {
    adminCookieHeader = cookieHeaderOf(adminLogin.cookies);
  }
}, 30000);

afterAll(async () => {
  for (const id of createdIdentityIds) {
    await kratosAdmin(`/identities/${id}`, { method: "DELETE" }).catch(() => {});
  }
  for (const uuid of createdProfileUuids) {
    await pool.query(`DELETE FROM public.user_invitations WHERE user_profile_uuid = $1`, [uuid]).catch(() => {});
    await pool.query(`DELETE FROM public.user_profiles WHERE uuid = $1`, [uuid]).catch(() => {});
  }
  for (const uuid of createdOrgUuids) {
    await pool.query(`DELETE FROM public.organizations WHERE uuid = $1`, [uuid]).catch(() => {});
  }
  await pool.end();
});

describe("W2 admin plane on the ory chain — end-user results", () => {
  it("1. fixture admin login — scaffolding sanity", async () => {
    if (!serverReachable) return;
    expect(adminCookieHeader, "admin login must succeed — run provision-user.ts first").toBeTruthy();
  }, 30000);

  it("2. SUSPEND — the user cannot log in, their session dies, kratos state inactive", async () => {
    if (!serverReachable) return;
    const username = `w2susp${RUN}`;
    const password = `Pw-${RUN}-suspend!`;
    const { identityId, profileUuid } = await createFixtureUser(username, password);

    // sanity: the user can log in before the suspension
    const before = await loginUser(username, password);
    expect(before.status).toBe(200);
    const liveCookie = cookieHeaderOf(before.cookies);
    expect(await meWithCookieHeader(liveCookie)).toBe(200);

    // the admin suspends them
    const version = await versionOf(profileUuid);
    const suspend = await adminPost(`/api/v1/auth/users/${profileUuid}/suspend?version=${version}`, {});
    expect(suspend.status, `suspend answered ${suspend.status}`).toBe(200);

    // kratos identity carries state inactive
    const identity = await (await kratosAdmin(`/identities/${identityId}`)).text().then((t) => extJsonParse(t)) as { state?: string };
    expect(identity.state).toBe("inactive");

    // new logins fail
    const after = await loginUser(username, password);
    expect(after.status).toBeGreaterThanOrEqual(400);

    // the session they held is dead
    expect(await meWithCookieHeader(liveCookie)).toBe(401);
  }, 60000);

  it("3. REACTIVATE — the user logs in again with the same password", async () => {
    if (!serverReachable) return;
    const username = `w2react${RUN}`;
    const password = `Pw-${RUN}-react!`;
    const { profileUuid } = await createFixtureUser(username, password);

    let version = await versionOf(profileUuid);
    const suspend = await adminPost(`/api/v1/auth/users/${profileUuid}/suspend?version=${version}`, {});
    expect(suspend.status).toBe(200);

    // locked-out in the middle — otherwise the reactivate proves nothing
    const loginSuspended = await loginUser(username, password);
    expect(loginSuspended.status).toBeGreaterThanOrEqual(400);

    version = await versionOf(profileUuid);
    const reactivate = await adminPost(`/api/v1/auth/users/${profileUuid}/reactivate?version=${version}`, {});
    expect(reactivate.status).toBe(200);

    const login = await loginUser(username, password);
    expect(login.status).toBe(200);
  }, 60000);

  it("4. DELETE+RESTORE — locked out while deleted, back with the SAME password after restore", async () => {
    if (!serverReachable) return;
    const username = `w2del${RUN}`;
    const password = `Pw-${RUN}-delete!`;
    const { profileUuid } = await createFixtureUser(username, password);

    // a live session exists BEFORE the delete — it must die with it
    const preDelete = await loginUser(username, password);
    expect(preDelete.status).toBe(200);
    const preDeleteCookie = cookieHeaderOf(preDelete.cookies);
    expect(await meWithCookieHeader(preDeleteCookie)).toBe(200);

    let version = await versionOf(profileUuid);
    const delRes = await fetch(`${BASE_URL}/api/v1/auth/users/${profileUuid}?version=${version}`, {
      method: "DELETE",
      headers: { cookie: adminCookieHeader },
    });
    expect(delRes.status).toBe(200);

    const loginDeleted = await loginUser(username, password);
    expect(loginDeleted.status).toBeGreaterThanOrEqual(400);

    // the session minted before the delete is dead too
    expect(await meWithCookieHeader(preDeleteCookie)).toBe(401);

    version = await versionOf(profileUuid);
    const restore = await adminPost(`/api/v1/auth/users/${profileUuid}/restore?version=${version}`, {});
    expect(restore.status).toBe(200);

    const loginRestored = await loginUser(username, password);
    expect(loginRestored.status).toBe(200);
  }, 60000);

  it("5. SELF-SERVICE password change — wrong current rejected, new works, sessions die", async () => {
    if (!serverReachable) return;
    const username = `w2self${RUN}`;
    const password = `Pw-${RUN}-self-old!`;
    const newPassword = `Pw-${RUN}-self-new!`;
    await createFixtureUser(username, password);

    const login = await loginUser(username, password);
    expect(login.status).toBe(200);
    const sessionCookie = cookieHeaderOf(login.cookies);

    // wrong current password rejected
    const wrong = await fetch(`${BASE_URL}/api/v1/auth/me/change-password`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: sessionCookie },
      body: extJsonStringify({ current_password: "wrong-wrong-wrong", newPassword }),
    });
    expect(wrong.status).toBe(400);

    // correct change succeeds
    const change = await fetch(`${BASE_URL}/api/v1/auth/me/change-password`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: sessionCookie },
      body: extJsonStringify({ current_password: password, newPassword }),
    });
    expect(change.status, `change answered ${change.status}`).toBe(200);

    // the pre-change session is dead (ratifica A)
    expect(await meWithCookieHeader(sessionCookie)).toBe(401);

    // old password dies at login, new works
    expect((await loginUser(username, password)).status).toBeGreaterThanOrEqual(400);
    expect((await loginUser(username, newPassword)).status).toBe(200);
  }, 60000);

  it("6. ADMIN password reset — old dies, new works, sessions die", async () => {
    if (!serverReachable) return;
    const username = `w2adm${RUN}`;
    const password = `Pw-${RUN}-adm-old!`;
    const newPassword = `Pw-${RUN}-adm-new!`;
    const { profileUuid } = await createFixtureUser(username, password);

    const login = await loginUser(username, password);
    const sessionCookie = cookieHeaderOf(login.cookies);

    const reset = await adminPost(`/api/v1/auth/users/${profileUuid}/change-password`, { newPassword });
    expect(reset.status, `admin reset answered ${reset.status}`).toBe(200);

    expect(await meWithCookieHeader(sessionCookie)).toBe(401);
    expect((await loginUser(username, password)).status).toBeGreaterThanOrEqual(400);
    expect((await loginUser(username, newPassword)).status).toBe(200);
  }, 60000);

  it("7. INVITATION end-to-end — the invitee completes onboarding and logs in with THEIR password", async () => {
    if (!serverReachable) return;
    const username = `w2inv${RUN}`;
    const chosenPassword = `Pw-${RUN}-chosen!`;

    // admin creates the user with invitation through the product path
    const create = await adminPost(`/api/v1/auth/users`, {
      username,
      display_name: `W2 Invited ${RUN}`,
      email: `${username}@e2e.local`,
      roles: ["test-role"],
      send_invitation: true,
    });
    expect(create.status, `create+invite answered ${create.status}: ${extJsonStringify(create.body)?.slice(0, 150)}`).toBe(201);

    // locate the created profile + invitation row
    const profileRow = await pool.query(`SELECT uuid, idp_code FROM public.user_profiles WHERE idp_username = $1 AND idp_org = $2`, [username, org]);
    expect(profileRow.rows.length).toBe(1);
    const profileUuid = profileRow.rows[0].uuid;
    createdProfileUuids.push(profileUuid);
    createdIdentityIds.push(profileRow.rows[0].idp_code);

    const invRow = await pool.query(`SELECT uuid, token_hash FROM public.user_invitations WHERE user_profile_uuid = $1 AND status = 'PENDING'`, [profileUuid]);
    expect(invRow.rows.length, "a pending invitation row must exist").toBe(1);
    const invitationUuid = invRow.rows[0].uuid;

    // documented seam: plant a known token over the row hash — the high-entropy
    // original travels only inside the mail body (herald territory); every
    // verification step below exercises the real product path.
    const knownToken = `w2spec-token-${RUN}`;
    await pool.query(`UPDATE public.user_invitations SET token_hash = $1 WHERE uuid = $2`, [sha256Hex(knownToken), invitationUuid]);

    // the invitee verifies the token (what /welcome does on load)
    const verify = await fetch(`${BASE_URL}/api/v1/auth/welcome/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: extJsonStringify({ token: knownToken }),
    });
    expect(verify.status).toBe(200);

    // asks for the OTP — offline inversion stands in for reading the mail
    const sendOtp = await fetch(`${BASE_URL}/api/v1/auth/welcome/send-otp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: extJsonStringify({ token: knownToken }),
    });
    expect(sendOtp.status, `send-otp answered ${sendOtp.status}`).toBe(200);

    const otpRow = await pool.query(`SELECT otp_hash FROM public.user_invitations WHERE uuid = $1`, [invitationUuid]);
    const otp = invertOtpHash(otpRow.rows[0]?.otp_hash ?? "");
    expect(otp, "the otp hash must invert — unsalted 6-digit sha256").toBeTruthy();

    const verifyOtp = await fetch(`${BASE_URL}/api/v1/auth/welcome/verify-otp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: extJsonStringify({ token: knownToken, otp_code: otp }),
    });
    expect(verifyOtp.status).toBe(200);

    // completes onboarding with the password THEY chose
    const complete = await fetch(`${BASE_URL}/api/v1/auth/welcome/complete`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: extJsonStringify({ token: knownToken, otp_code: otp, new_password: chosenPassword }),
    });
    expect(complete.status, `complete answered ${complete.status}: ${(await complete.clone().text()).slice(0, 150)}`).toBe(200);

    // the invitee logs in with their chosen password
    const login = await loginUser(username, chosenPassword);
    expect(login.status).toBe(200);
  }, 90000);

  it("8. PROFILE UPDATE — email reaches kratos traits, roles written object-shaped", async () => {
    if (!serverReachable) return;
    const username = `w2prof${RUN}`;
    const password = `Pw-${RUN}-prof!`;
    const { identityId, profileUuid } = await createFixtureUser(username, password);

    const newEmail = `w2prof-new-${RUN}@e2e.local`;
    const version = await versionOf(profileUuid);
    const update = await fetch(`${BASE_URL}/api/v1/auth/users/${profileUuid}`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: adminCookieHeader },
      body: extJsonStringify({ entity: { email: newEmail, roles: ["test-role-2"], version } }),
    });
    expect(update.status, `update answered ${update.status}`).toBe(200);

    // kratos traits carry the new email (recovery depends on it)
    const identity = await (await kratosAdmin(`/identities/${identityId}`)).text().then((t) => extJsonParse(t)) as { traits?: { email?: string } };
    expect(identity.traits?.email).toBe(newEmail);

    // the row carries roles object-shaped
    const row = await pool.query(`SELECT roles FROM public.user_profiles WHERE uuid = $1`, [profileUuid]);
    const roles = row.rows[0]?.roles;
    expect(Array.isArray(roles)).toBe(true);
    expect(typeof roles[0]).toBe("object");
    expect(roles[0].name).toBe("test-role-2");
    expect(roles[0].owner).toBe(org);
  }, 60000);

  it("9. ORG/ROLE admin plane — CRUD succeeds on the local-pure plane", async () => {
    if (!serverReachable) return;
    // organization create through the entity surface
    const orgName = `w2-org-${RUN}`;
    const createOrg = await adminPost(`/api/v1/entities/organization`, {
      entity: { display_name: `W2 Org ${RUN}`, idp_name: orgName },
    });
    expect([200, 201], `org create answered ${createOrg.status}: ${extJsonStringify(createOrg.body)?.slice(0, 150)}`).toContain(createOrg.status);

    const orgRow = await pool.query(`SELECT uuid FROM public.organizations WHERE idp_name = $1`, [orgName]);
    expect(orgRow.rows.length, "the organization row must exist locally").toBe(1);
    createdOrgUuids.push(orgRow.rows[0].uuid);

    // role create through the role_mappings surface
    const roleRes = await adminPost(`/api/v1/entities/role_mapping`, {
      entity: { idp_role: `w2-role-${RUN}`, permissions: ["entity.user_profile.read"], idp_org: org },
    });
    expect([200, 201], `role create answered ${roleRes.status}: ${extJsonStringify(roleRes.body)?.slice(0, 150)}`).toContain(roleRes.status);

    const roleRow = await pool.query(`SELECT idp_role FROM public.role_mappings WHERE idp_role = $1`, [`w2-role-${RUN}`]);
    expect(roleRow.rows.length, "the role mapping row must exist locally").toBe(1);
    await pool.query(`DELETE FROM public.role_mappings WHERE idp_role = $1`, [`w2-role-${RUN}`]);
  }, 60000);
});
