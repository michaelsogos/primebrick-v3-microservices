/**
 * E3.1 — the edge frontier vertical, end-user contract (iam lane).
 *
 * The end-user result codified here: with the edge (oathkeeper) deployed in
 * front of Lancelot, a browser user logs in and uses the application THROUGH
 * the edge exactly as before — while underneath, per the ratified contract
 * (iam-edge-lancelot-contract.md, R-IAM-1): the edge validates the user's
 * pb_at cookie LIVE via hydra introspection on every request, mints its own
 * RS256 attestation, and Lancelot validates ONLY that attestation. Direct
 * user credentials presented to Lancelot are INERT — the architectural
 * enforcement measurable as a 401.
 *
 * Contracts pinned:
 *  1. login through the edge — POST /api/v1/auth/login is a public-table
 *     route: passes the edge unauthenticated, response and pb_at/pb_rt
 *     cookies flow back through unchanged.
 *  2. session usable through the edge — GET /api/v1/auth/me carrying the
 *     pb_at cookie answers 200 with THIS user's identity: edge introspected,
 *     attestation minted, Lancelot validated the attestation and resolved
 *     the session downstream. The vertical proof.
 *  3. direct cookie inert — the SAME pb_at cookie presented directly to
 *     Lancelot (bypassing the edge, in-network) is rejected 401: user
 *     credentials never authenticate at Lancelot when frontier mode is
 *     active (R-IAM-1 enforcement — pass-through hygiene per contract §4:
 *     the cookie passing the boundary is inert downstream BY CONSTRUCTION).
 *  4. direct bearer inert — the user access token as an Authorization
 *     Bearer header direct at Lancelot is likewise 401.
 *  5. revocation visible at the edge on the very next request — after
 *     logout (public-table route, revokes server-side measured E2.3), the
 *     same cookie through the edge answers 401: introspection is live,
 *     never cached (R-IAM-10).
 *  6. public discovery passes unauthenticated — GET /api/v1/auth/config
 *     through the edge without any credential answers 2xx (public table §3.2).
 *  7. unauthenticated authed-route — GET /api/v1/auth/me through the edge
 *     without credentials answers 401 JSON (never an HTML error page).
 *
 * Network topology note (measured 2026-12-29, ledgered): the shared UAT
 * `lancelot` container lives on the SAME docker network — the bare hostname
 * `lancelot` resolves to IT, never to the lane. Direct-lancelot legs MUST
 * use the explicit lane hostname `lancelot-iam`.
 *
 * Environment precondition (honest separation, same doctrine as E2): the
 * lane owns the deployment — edge rules production-shaped, edge config rows
 * in the DB, frontier mode active. The spec asserts the target state and
 * fails with diagnosis when the environment is not there yet. RED-first by
 * contract: today the edge answers 404 on every /api/v1 route (probe rules
 * match only /probe and /browser) and Lancelot has no frontier validation.
 *
 * Fixture doctrine: identical to login-ory-chain.spec.ts — RUN-unique kratos
 * identity + user_profiles row, teardown deletion, shared state never touched.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { randomUUID, randomBytes } from "node:crypto";

// Endpoint resolution — test-harness env (never product config).
const EDGE_URL = process.env.SPEC_EDGE_URL ?? "http://localhost:4455";
const DIRECT_URL = process.env.SPEC_DIRECT_URL ?? "http://localhost:3001";
const KRATOS_ADMIN = process.env.SPEC_KRATOS_ADMIN ?? "http://localhost:4434";
const RUN = Date.now().toString(36);
const PROBE_USERNAME = `probe_e31_${RUN}`;
const PROBE_PASSWORD = `E31!${randomBytes(9).toString("hex")}`;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

let edgeReachable = false;
let directReachable = false;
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
    const res = await fetch(`${EDGE_URL}/api/v1/health`, { signal: AbortSignal.timeout(3000) });
    edgeReachable = res.status < 500 || res.status === 404; // 404 pre-rules is still a live edge
  } catch {
    edgeReachable = false;
  }
  try {
    const res = await fetch(`${DIRECT_URL}/api/v1/health`, { signal: AbortSignal.timeout(3000) });
    directReachable = res.status < 500;
  } catch {
    directReachable = false;
  }
  if (!edgeReachable || !directReachable) return;

  const orgRow = await pool.query(
    `SELECT idp_org FROM public.user_profiles WHERE idp_username = 'admin' LIMIT 1`,
  );
  const fixtureOrg = orgRow.rows[0]?.idp_org ?? null;
  if (!fixtureOrg) throw new Error("fixture org unresolvable — admin row carries no idp_org");

  const loginId = `${fixtureOrg}:${PROBE_USERNAME}`;
  const create = await kratosAdmin("/identities", {
    method: "POST",
    body: JSON.stringify({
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
  const identity = (await create.json()) as { id: string };
  kratosIdentityId = identity.id;

  profileUuid = randomUUID();
  await pool.query(
    `INSERT INTO public.user_profiles
       (uuid, idp_code, idp_org, idp_username, email, display_name, roles,
        onboarding_completed, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, true, 'probe-e31', 'probe-e31')`,
    [
      profileUuid,
      kratosIdentityId,
      fixtureOrg,
      PROBE_USERNAME,
      `${PROBE_USERNAME}@probe.local`,
      `Probe ${RUN}`,
      JSON.stringify([{ name: "probe-role", display_name: "Probe Role", owner: fixtureOrg }]),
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
  const out: Record<string, string> = {};
  for (const header of res.headers.getSetCookie()) {
    const [pair] = header.split(";");
    const idx = pair.indexOf("=");
    out[pair.slice(0, idx).trim()] = pair.slice(idx + 1);
  }
  return out;
}

function skipIfUnreachable(): boolean {
  if (!edgeReachable || !directReachable) {
    console.log(`edge=${edgeReachable} direct=${directReachable} — skip-cleanly`);
    return true;
  }
  return false;
}

describe("E3.1 — the edge frontier vertical", () => {
  // Shared session state across the sequential journey legs.
  let cookies: Record<string, string> = {};

  it("leg 1 — login through the edge: 200 + pb cookies flow back through", async () => {
    if (skipIfUnreachable()) return;
    const res = await fetch(`${EDGE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: PROBE_USERNAME, password: PROBE_PASSWORD }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; user?: { username: string } };
    expect(body.success).toBe(true);
    expect(body.user?.username).toBe(PROBE_USERNAME);
    cookies = parseSetCookies(res);
    expect(cookies.pb_at).toBeTruthy();
    expect(cookies.pb_rt).toBeTruthy();
  });

  it("leg 2 — session usable through the edge: /auth/me answers this user's identity", async () => {
    if (skipIfUnreachable()) return;
    expect(cookies.pb_at).toBeTruthy();
    const res = await fetch(`${EDGE_URL}/api/v1/auth/me`, {
      headers: { Cookie: `pb_at=${cookies.pb_at}` },
    });
    expect(res.status).toBe(200);
    // Response shape pinned against the real handler (auth-session.router.ts:125 —
    // measured after an honest spec failure: identity lives in profile, never
    // in a top-level user object): the profile IS the user_profiles master row.
    const body = (await res.json()) as { success: boolean; profile?: { idp_username: string; uuid: string } };
    expect(body.success).toBe(true);
    expect(body.profile?.idp_username).toBe(PROBE_USERNAME);
    expect(body.profile?.uuid).toBe(profileUuid);
  });

  it("leg 3 — the same cookie direct at Lancelot is INERT (R-IAM-1 enforcement)", async () => {
    if (skipIfUnreachable()) return;
    expect(cookies.pb_at).toBeTruthy();
    const res = await fetch(`${DIRECT_URL}/api/v1/auth/me`, {
      headers: { Cookie: `pb_at=${cookies.pb_at}` },
    });
    expect(res.status).toBe(401);
  });

  it("leg 4 — the user token as direct Bearer at Lancelot is INERT", async () => {
    if (skipIfUnreachable()) return;
    expect(cookies.pb_at).toBeTruthy();
    const res = await fetch(`${DIRECT_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${cookies.pb_at}` },
    });
    expect(res.status).toBe(401);
  });

  it("leg 5 — revocation visible at the edge on the very next request", async () => {
    if (skipIfUnreachable()) return;
    // fresh session so the leg is self-contained
    const login = await fetch(`${EDGE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: PROBE_USERNAME, password: PROBE_PASSWORD }),
    });
    expect(login.status).toBe(200);
    const fresh = parseSetCookies(login);
    const alive = await fetch(`${EDGE_URL}/api/v1/auth/me`, {
      headers: { Cookie: `pb_at=${fresh.pb_at}` },
    });
    expect(alive.status).toBe(200);
    // logout is a public-table route — passes the edge, revokes server-side
    const logout = await fetch(`${EDGE_URL}/api/v1/auth/logout`, {
      method: "POST",
      headers: { Cookie: `pb_at=${fresh.pb_at}` },
    });
    expect(logout.status).toBeLessThan(500);
    const after = await fetch(`${EDGE_URL}/api/v1/auth/me`, {
      headers: { Cookie: `pb_at=${fresh.pb_at}` },
    });
    expect(after.status).toBe(401);
  });

  it("leg 6 — public discovery passes the edge unauthenticated", async () => {
    if (skipIfUnreachable()) return;
    const res = await fetch(`${EDGE_URL}/api/v1/auth/config`);
    expect(res.status).toBeGreaterThanOrEqual(200);
    expect(res.status).toBeLessThan(400);
  });

  it("leg 7 — unauthenticated authed-route through the edge: 401 JSON", async () => {
    if (skipIfUnreachable()) return;
    const res = await fetch(`${EDGE_URL}/api/v1/auth/me`);
    expect(res.status).toBe(401);
    const contentType = res.headers.get("content-type") ?? "";
    expect(contentType).toContain("json");
  });
});
