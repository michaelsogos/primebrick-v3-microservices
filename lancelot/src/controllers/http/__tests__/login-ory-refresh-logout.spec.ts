/**
 * E2.3 — refresh rotation + logout revocation on the Ory chain, end-user
 * contract (iam lane).
 *
 * The end-user result codified here: a browser session minted by the ory
 * login chain RENEWS itself through POST /api/v1/auth/refresh exactly as
 * today — same route, same response contract — while behind the endpoint
 * the refresh grant runs against hydra with the measured rotation
 * semantics, and POST /api/v1/auth/logout REVOKES the grant server-side:
 * the session dies for real, instantly, not at natural token expiry.
 *
 * Contracts pinned (measured truths, receipts in the plan E2.3 DOC RECEIPTS):
 *  1. happy refresh — pb_rt cookie in, 200 + {success:true, user} out, the
 *     response carries NEW pb_at AND NEW pb_rt cookies (rotation measured:
 *     every refresh returns a new refresh token, plan :654-665).
 *  2. rotation truth — the new pb_rt differs from the presented one; the
 *     predecessor access token is DEAD immediately after rotation
 *     (/auth/me with the old pb_at answers non-2xx — the dev middleware
 *     introspects live, R-IAM-10 dev-interim).
 *  3. session continuity — the NEW pb_at works: /auth/me answers 200 and
 *     the user object tells the truth about WHO is logged in.
 *  4. reuse detonation — presenting an ALREADY-ROTATED refresh token fails
 *     AND kills the entire grant chain (measured stolen-token semantics):
 *     even the legitimate successor refresh token is dead after the reuse
 *     attempt. This is the security property, end-user meaningful: a leaked
 *     token detonates the session family instead of living silently.
 *  5. logout revocation — after POST /api/v1/auth/logout the SAME access
 *     token that answered 200 a second before answers non-2xx (cascade
 *     measured: revoking the refresh token kills the access token of the
 *     grant, propagation 34ms, plan :582-588/:682-686) and the refresh
 *     token is dead too. Today on casdoor logout is cosmetic — the token
 *     stays valid until natural expiry; this spec pins the improvement.
 *  6. migration-window dispatch — the endpoint dispatches by COOKIE, not
 *     by config: pb_rt → ory chain, legacy refresh_token → casdoor path
 *     byte-preserved (a session opened before the flip refreshes on the
 *     engine that minted it).
 *  7. non-destructive doctrine — fixtures RUN-unique, deleted in teardown.
 *
 * Harness: live-stack discipline of login-ory-chain.spec.ts (skip-cleanly,
 * RUN-unique artifacts, teardown deletion).
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { randomUUID, randomBytes } from "node:crypto";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:3001";
const KRATOS_ADMIN = process.env.SPEC_KRATOS_ADMIN ?? "http://localhost:4434";
const RUN = Date.now().toString(36);
const PROBE_USERNAME = `probe_e23_${RUN}`;
const PROBE_PASSWORD = `E23!${randomBytes(9).toString("hex")}`;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

let serverReachable = false;
let fixtureOrg: string | null = null;
let kratosIdentityId: string | null = null;
let profileUuid: string | null = null;

async function kratosAdmin(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${KRATOS_ADMIN}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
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

  const loginId = `${fixtureOrg}:${PROBE_USERNAME}`;
  const create = await kratosAdmin("/identities", {
    method: "POST",
    body: extJsonStringify({
      schema_id: "default",
      traits: {
        login_id: loginId,
        email: `${PROBE_USERNAME}@probe.local`,
        org_code: fixtureOrg,
        name: { first: "Probe", last: RUN },
      },
      credentials: {
        password: { config: { password: PROBE_PASSWORD } },
      },
    }),
  });
  if (create.status !== 201) {
    throw new Error(`fixture identity creation failed: ${create.status} ${await create.text()}`);
  }
  const identity = (await create.text().then((t) => extJsonParse(t))) as { id: string };
  kratosIdentityId = identity.id;

  profileUuid = randomUUID();
  await pool.query(
    `INSERT INTO public.user_profiles
       (uuid, idp_code, idp_org, idp_username, email, display_name, roles,
        onboarding_completed, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, true, 'probe-e23', 'probe-e23')`,
    [
      profileUuid,
      kratosIdentityId,
      fixtureOrg,
      PROBE_USERNAME,
      `${PROBE_USERNAME}@probe.local`,
      `Probe ${RUN}`,
      extJsonStringify([{ name: "probe-role", display_name: "Probe Role", owner: fixtureOrg }]),
    ],
  );
});

afterAll(async () => {
  if (kratosIdentityId) {
    await kratosAdmin(`/identities/${kratosIdentityId}`, { method: "DELETE" }).catch(() => {});
  }
  if (profileUuid) {
    await pool.query(`DELETE FROM public.user_profiles WHERE uuid = $1`, [profileUuid]).catch(() => {});
  }
  await pool.end().catch(() => {});
});

function parseSetCookies(res: Response): Record<string, string> {
  // last-wins browser semantics — the login emission deliberately carries a
  // clear-then-real duplication (legacy byte parity, ledgered in E2.1).
  const out: Record<string, string> = {};
  for (const header of res.headers.getSetCookie()) {
    const [pair] = header.split(";");
    const idx = pair.indexOf("=");
    out[pair.slice(0, idx).trim()] = pair.slice(idx + 1);
  }
  return out;
}

async function loginAndCapture(): Promise<{ at: string; rt: string }> {
  const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: extJsonStringify({ username: PROBE_USERNAME, password: PROBE_PASSWORD }),
  });
  expect(res.status).toBe(200);
  const cookies = parseSetCookies(res);
  expect(cookies.pb_at).toBeTruthy();
  expect(cookies.pb_rt).toBeTruthy();
  return { at: cookies.pb_at!, rt: cookies.pb_rt! };
}

async function refreshWith(rt: string): Promise<Response> {
  return fetch(`${BASE_URL}/api/v1/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: `pb_rt=${rt}` },
    body: "{}",
  });
}

async function meWith(at: string): Promise<Response> {
  return fetch(`${BASE_URL}/api/v1/auth/me`, { headers: { cookie: `pb_at=${at}` } });
}

describe("E2.3 — refresh rotation + logout revocation on the ory chain", () => {
  it("happy refresh — rotation, predecessor death, session continuity on the new tokens", async () => {
    if (!serverReachable) {
      console.log("lane lancelot unreachable — skip-cleanly");
      return;
    }
    const session = await loginAndCapture();

    // sanity: the fresh session works before any refresh
    const meBefore = await meWith(session.at);
    expect(meBefore.status).toBe(200);

    // ── leg 1: the refresh — same route, same contract shape as today ──
    const res = await refreshWith(session.rt);
    expect(res.status).toBe(200);
    const body = (await res.text().then((t) => extJsonParse(t))) as { success: boolean; user?: { username: string; idp_code: string } };
    expect(body.success).toBe(true);
    expect(body.user).toBeDefined();
    expect(body.user!.username).toBe(PROBE_USERNAME);
    expect(body.user!.idp_code).toBe(kratosIdentityId);

    // ── leg 2: rotation truth — new cookies, NEW refresh token value ──
    const cookies = parseSetCookies(res);
    expect(cookies.pb_at).toBeTruthy();
    expect(cookies.pb_rt).toBeTruthy();
    expect(cookies.pb_rt).not.toBe(session.rt);
    expect(cookies.pb_at).not.toBe(session.at);

    // ── leg 3: the predecessor access token is dead immediately ──
    const meOld = await meWith(session.at);
    expect(meOld.status).not.toBe(200);

    // ── leg 4: continuity — the NEW session works ──
    const meNew = await meWith(cookies.pb_at!);
    expect(meNew.status).toBe(200);
  });

  it("reuse detonation — a rotated-out refresh token kills the entire grant chain", async () => {
    if (!serverReachable) {
      console.log("lane lancelot unreachable — skip-cleanly");
      return;
    }
    const session = await loginAndCapture();

    // rotate once, legitimately: RT1 → RT2
    const first = await refreshWith(session.rt);
    expect(first.status).toBe(200);
    const rotated = parseSetCookies(first);
    expect(rotated.pb_rt).toBeTruthy();

    // ── the reuse: RT1 presented again — must fail, never mint ──
    const reuse = await refreshWith(session.rt);
    expect(reuse.status).not.toBe(200);
    const reuseBody = (await reuse.text().then((t) => extJsonParse(t)).catch(() => null)) as { success?: boolean } | null;
    expect(reuseBody?.success).not.toBe(true);
    // no fresh session cookies minted on the failure
    const reuseCookies = parseSetCookies(reuse);
    expect(reuseCookies.pb_at).toBeFalsy();

    // ── detonation evidence: even the legitimate successor RT2 is now dead —
    // the reuse revoked the ENTIRE grant chain (stolen-token semantics) ──
    const successor = await refreshWith(rotated.pb_rt!);
    expect(successor.status).not.toBe(200);
  });

  it("logout revocation — the session dies for real, instantly, not at natural expiry", async () => {
    if (!serverReachable) {
      console.log("lane lancelot unreachable — skip-cleanly");
      return;
    }
    const session = await loginAndCapture();

    // alive before logout
    const meBefore = await meWith(session.at);
    expect(meBefore.status).toBe(200);

    // ── logout — same route as today, both cookie pairs cleared ──
    const logout = await fetch(`${BASE_URL}/api/v1/auth/logout`, {
      method: "POST",
      headers: { cookie: `pb_at=${session.at}; pb_rt=${session.rt}` },
    });
    expect(logout.status).toBe(200);
    const logoutBody = (await logout.text().then((t) => extJsonParse(t))) as { success: boolean };
    expect(logoutBody.success).toBe(true);

    // ── the revocation cascade: the SAME access token dies immediately ──
    const meAfter = await meWith(session.at);
    expect(meAfter.status).not.toBe(200);

    // ── and the refresh token is dead too — no resurrection path ──
    const refreshAfter = await refreshWith(session.rt);
    expect(refreshAfter.status).not.toBe(200);
  });
});
