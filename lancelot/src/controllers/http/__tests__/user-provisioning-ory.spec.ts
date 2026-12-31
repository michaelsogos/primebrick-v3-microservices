/**
 * W0 — user provisioning on the Ory chain, end-user contract (iam lane,
 * casdoor retirement E4).
 *
 * The end-user result codified here: an administrator creates a user through
 * the product surface (POST /api/v1/auth/users) and the created user can
 * IMMEDIATELY log in through POST /api/v1/auth/login on the Ory chain —
 * the identity exists in kratos, the password verifies, the session works
 * downstream. Before E4 the endpoint wrote the user to casdoor only, and
 * the login chain (pure Ory) could never see that user: provisioning was
 * broken end-to-end for real humans.
 *
 * Contracts pinned:
 *  1. admin session — a fixture admin (kratos identity + user_profiles row
 *     carrying idp_is_admin) logs in and reaches the protected surface.
 *  2. create — POST /api/v1/auth/users answers success for a RUN-unique
 *     user with password.
 *  3. identity truth — the created user EXISTS in kratos under the composite
 *     login_id `{org}:{username}` (non-vacuity: provisioning really writes
 *     the authentication system, not a dead shadow).
 *  4. login — the created user logs in through the ory chain: 200,
 *     success:true, pb_at/pb_rt cookies minted.
 *  5. session usability — GET /api/v1/auth/me carrying pb_at answers 200.
 *  6. non-destructive doctrine — RUN-unique artifacts, teardown deletes
 *     kratos identities + user_profiles rows created by this run; the
 *     platform's own admin row is never touched.
 *
 * Harness: live-stack discipline of login-ory-chain.spec.ts (skip-cleanly,
 * kratos admin API for fixture bootstrap only — the product path is the
 * testee, never the fixture).
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { randomUUID, randomBytes } from "node:crypto";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:3003";
const KRATOS_ADMIN = process.env.SPEC_KRATOS_ADMIN ?? "http://localhost:4434";

const RUN = Date.now().toString(36);
const ADMIN_USERNAME = `w0admin_${RUN}`;
const ADMIN_PASSWORD = `W0admin-${randomBytes(8).toString("hex")}!`;
const USER_USERNAME = `w0user_${RUN}`;
const USER_PASSWORD = `W0user-${randomBytes(8).toString("hex")}!`;
const USER_DISPLAY = `W0 User ${RUN}`;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

let serverReachable = false;
let fixtureOrg: string | null = null;
let adminIdentityId: string | null = null;
let adminProfileUuid: string | null = null;
let createdIdentityId: string | null = null;
let createdProfileUuid: string | null = null;
let adminCookieHeader: string | null = null;
let userCookieHeader: string | null = null;

function compositeLoginId(org: string, username: string): string {
  return `${org}:${username}`;
}

async function kratosAdmin(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${KRATOS_ADMIN}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
}

async function createKratosIdentity(org: string, username: string, password: string, email: string) {
  const create = await kratosAdmin("/identities", {
    method: "POST",
    body: extJsonStringify({
      schema_id: "default",
      traits: {
        login_id: compositeLoginId(org, username),
        email,
        org_code: org,
        name: { first: "W0", last: RUN },
      },
      credentials: { password: { config: { password } } },
    }),
  });
  if (create.status !== 201) {
    throw new Error(`kratos fixture creation failed: ${create.status} ${await create.text()}`);
  }
  return ((await create.text().then((t) => extJsonParse(t))) as { id: string }).id;
}

async function loginAndGetCookies(username: string, password: string) {
  const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: extJsonStringify({ username, password }),
  });
  const cookies = res.headers.getSetCookie?.() ?? [];
  if (res.status !== 200) {
    const body = await res.text().catch(() => "");
    throw new Error(`login as ${username} answered ${res.status}: ${body.slice(0, 200)}`);
  }
  return { res, cookies };
}

function parseSetCookies(cookies: string[]): Record<string, string> {
  // duplicate names collapse last-wins — the login flow can emit more than one
  // pb_at entry and the final one is the valid token (measured: the first may
  // be a clearing/partial value; raw-joining duplicates makes the server take
  // the FIRST occurrence and the session dies 401 — harness artifact class).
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

async function cleanupKratosIdentity(id: string | null) {
  if (!id) return;
  await kratosAdmin(`/identities/${id}`, { method: "DELETE" }).catch(() => {});
}

beforeAll(async () => {
  try {
    const res = await fetch(`${BASE_URL}/api/v1/health`, { signal: AbortSignal.timeout(3000) });
    serverReachable = res.status < 500;
  } catch {
    serverReachable = false;
  }
  if (!serverReachable) return;

  const orgRow = await pool.query(
    `SELECT idp_org FROM public.user_profiles WHERE idp_username = 'admin' LIMIT 1`,
  );
  fixtureOrg = orgRow.rows[0]?.idp_org ?? null;
  if (!fixtureOrg) throw new Error("fixture org unresolvable — admin row carries no idp_org");

  // fixture admin — bootstrap-only use of the kratos admin API: the testee is
  // the PRODUCT creation path, the admin caller is scaffolding.
  adminIdentityId = await createKratosIdentity(fixtureOrg, ADMIN_USERNAME, ADMIN_PASSWORD, `${ADMIN_USERNAME}@probe.local`);
  adminProfileUuid = randomUUID();
  await pool.query(
    `INSERT INTO public.user_profiles
       (uuid, idp_code, idp_org, idp_username, email, display_name, roles,
        idp_is_admin, idp_is_verified, idp_email_verified,
        onboarding_completed, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, true, true, true, true, 'probe-w0', 'probe-w0')`,
    [adminProfileUuid, adminIdentityId, fixtureOrg, ADMIN_USERNAME, `${ADMIN_USERNAME}@probe.local`, `W0 Admin ${RUN}`,
     extJsonStringify([{ name: "administrators", display_name: "Administrators", owner: fixtureOrg }])],
  );
}, 30000);

afterAll(async () => {
  if (createdProfileUuid) {
    await pool.query(`DELETE FROM public.user_profiles WHERE uuid = $1`, [createdProfileUuid]).catch(() => {});
  }
  if (adminProfileUuid) {
    await pool.query(`DELETE FROM public.user_profiles WHERE uuid = $1`, [adminProfileUuid]).catch(() => {});
  }
  await cleanupKratosIdentity(createdIdentityId);
  await cleanupKratosIdentity(adminIdentityId);
  await pool.end().catch(() => {});
}, 30000);

describe("W0 user provisioning on the Ory chain", () => {
  it("1. fixture admin logs in — the caller session is real", async () => {
    if (!serverReachable) return;
    const { res, cookies } = await loginAndGetCookies(ADMIN_USERNAME, ADMIN_PASSWORD);
    expect(res.status).toBe(200);
    const body = (await res.text().then((t) => extJsonParse(t))) as { success?: boolean };
    expect(body.success).toBe(true);
    adminCookieHeader = cookieHeaderOf(cookies);
  }, 30000);

  it("2. POST /api/v1/auth/users creates the user — product path answers success", async () => {
    if (!serverReachable) return;
    expect(adminCookieHeader, "leg 1 must have captured the admin session").toBeTruthy();
    const res = await fetch(`${BASE_URL}/api/v1/auth/users`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: adminCookieHeader! },
      body: extJsonStringify({
        username: USER_USERNAME,
        password: USER_PASSWORD,
        display_name: USER_DISPLAY,
        email: `${USER_USERNAME}@probe.local`,
        roles: ["probe-created-role"],
        send_invitation: false,
      }),
    });
    const body = (await res.text().then((t) => extJsonParse(t)).catch(() => ({}))) as { success?: boolean; uuid?: string; detail?: string };
    expect(res.status, `create user answered ${res.status}: ${extJsonStringify(body).slice(0, 300)}`).toBe(201);
    expect(body.success).toBe(true);
    // capture for teardown — the profile uuid is resolvable by username
    const row = await pool.query(`SELECT uuid FROM public.user_profiles WHERE idp_username = $1`, [USER_USERNAME]);
    createdProfileUuid = row.rows[0]?.uuid ?? null;
    expect(createdProfileUuid).not.toBeNull();
  }, 30000);

  it("3. identity truth — the created user EXISTS in kratos under the composite login_id", async () => {
    if (!serverReachable) return;
    const row = await pool.query(`SELECT idp_code FROM public.user_profiles WHERE idp_username = $1`, [USER_USERNAME]);
    const idpCode = row.rows[0]?.idp_code;
    expect(idpCode, "user_profiles row must exist and carry the identity code").toBeTruthy();
    // non-vacuity anchor: the identity code resolves to a REAL kratos identity
    // whose login_id is the composite — never a casdoor shadow.
    const lookup = await kratosAdmin(`/identities/${idpCode}`);
    expect(
      lookup.status,
      `kratos lookup of ${idpCode} answered ${lookup.status} — the user does not exist in the authentication system`,
    ).toBe(200);
    const identity = (await lookup.text().then((t) => extJsonParse(t))) as { id: string; traits?: { login_id?: string } };
    expect(identity.traits?.login_id).toBe(compositeLoginId(fixtureOrg!, USER_USERNAME));
    createdIdentityId = identity.id;
  }, 30000);

  it("4. the created user logs in through the ory chain — 200 + cookies", async () => {
    if (!serverReachable) return;
    const { res, cookies } = await loginAndGetCookies(USER_USERNAME, USER_PASSWORD);
    expect(res.status, `created user login answered ${res.status}`).toBe(200);
    const body = (await res.text().then((t) => extJsonParse(t))) as { success?: boolean; user?: { username?: string } };
    expect(body.success).toBe(true);
    expect(body.user?.username).toBe(USER_USERNAME);
    const names = cookies.map((c) => c.split("=")[0]);
    expect(names).toContain("pb_at");
    expect(names).toContain("pb_rt");
    userCookieHeader = cookieHeaderOf(cookies);
  }, 30000);

  it("5. session usability — GET /api/v1/auth/me with pb_at answers 200", async () => {
    if (!serverReachable) return;
    expect(userCookieHeader, "leg 4 must have captured the user session").toBeTruthy();
    const me = await fetch(`${BASE_URL}/api/v1/auth/me`, { headers: { cookie: userCookieHeader! } });
    expect(me.status).toBe(200);
    const body = (await me.text().then((t) => extJsonParse(t))) as { success?: boolean };
    expect(body.success).toBe(true);
  }, 30000);
});
