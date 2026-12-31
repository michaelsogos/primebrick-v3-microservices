/**
 * R1 — the frontier vertical in the CORRECTED topology, end-user contract
 * (iam lane — remediation of the E3.1 topology incident, ledgered in
 * iam-ory-replaces-casdoor.md "INCIDENTE TOPOLOGIA E3", 2026-12-29).
 *
 * The ratified topology (user doctrine 2026-12-29, plan §5 of the incident
 * section): the browser/frontend connects ONLY to Lancelot — never to
 * oathkeeper, in no deployment. Lancelot is the first application hop:
 * rate limiting in front of everything, then for authenticated routes it
 * delegates verification to the oathkeeper DECISION API behind it
 * (server-to-server, in-network), receives the verdict plus a freshly
 * minted RS256 attestation in the decision response, validates that
 * attestation OFFLINE, and composes the session. Lancelot never validates
 * user credentials itself — the verification logic lives in oathkeeper,
 * which knows how to call hydra/kratos.
 *
 * This spec connects ONLY to lancelot-iam — oathkeeper's proxy port is
 * never touched BY CONSTRUCTION: the browser plane requires nothing of it.
 *
 * Contracts pinned:
 *  1. login direct at Lancelot — POST /api/v1/auth/login answers 200 with
 *     pb_at/pb_rt cookies. The browser needs no other endpoint, ever.
 *  2. session usable direct — GET /api/v1/auth/me carrying pb_at answers
 *     200 with THIS user's identity. The vertical proof: underneath,
 *     Lancelot called the decision API, received verdict+attestation,
 *     validated the signature offline and resolved the session downstream.
 *  3. the same session token as a Bearer header validates too — the
 *     machine-plane uniformity: API clients present bearer tokens directly
 *     to Lancelot, the same decision pipeline introspects them. (This pin
 *     is the exact inverse of the retired E3.1 pin — in the wrong topology
 *     direct credentials were inert because Lancelot only accepted
 *     proxy-injected attestations.)
 *  4. garbage cookie rejected — 401: verification is real delegation,
 *     never pass-through.
 *  5. unauthenticated authed-route — 401 JSON, never an HTML error page.
 *  6. revocation visible on the very next request — after logout the same
 *     cookie answers 401: the decision pipeline introspects LIVE on every
 *     request, never cached (R-IAM-10 preserved).
 *  7. public discovery without credentials — GET /api/v1/auth/config
 *     answers 2xx.
 *
 * Network topology note (measured 2026-12-29): the shared UAT `lancelot`
 * container lives on the SAME docker network — the bare hostname `lancelot`
 * resolves to IT, never to the lane. The spec MUST use the explicit lane
 * hostname `lancelot-iam`.
 *
 * Fixture doctrine: identical to login-ory-chain.spec.ts — RUN-unique
 * kratos identity + user_profiles row, teardown deletion, shared state
 * never touched.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { randomUUID, randomBytes } from "node:crypto";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

// Endpoint resolution — test-harness env (never product config). ONE
// endpoint only: the browser plane knows Lancelot and nothing else.
const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:3001";
const KRATOS_ADMIN = process.env.SPEC_KRATOS_ADMIN ?? "http://localhost:4434";
const RUN = Date.now().toString(36);
const PROBE_USERNAME = `probe_r1_${RUN}`;
const PROBE_PASSWORD = `R1!${randomBytes(9).toString("hex")}`;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

let laneReachable = false;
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
    laneReachable = res.status < 500;
  } catch {
    laneReachable = false;
  }
  if (!laneReachable) return;

  const orgRow = await pool.query(
    `SELECT idp_org FROM public.user_profiles WHERE idp_username = 'admin' LIMIT 1`,
  );
  const fixtureOrg = orgRow.rows[0]?.idp_org ?? null;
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
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, true, 'probe-r1', 'probe-r1')`,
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
  const out: Record<string, string> = {};
  for (const header of res.headers.getSetCookie()) {
    const [pair] = header.split(";");
    const idx = pair.indexOf("=");
    out[pair.slice(0, idx).trim()] = pair.slice(idx + 1);
  }
  return out;
}

function skipIfUnreachable(): boolean {
  if (!laneReachable) {
    console.log("lane unreachable — skip-cleanly");
    return true;
  }
  return false;
}

describe("R1 — the frontier vertical, decision topology (browser direct at Lancelot)", () => {
  // Shared session state across the sequential journey legs.
  let cookies: Record<string, string> = {};

  it("leg 1 — login direct at Lancelot: 200 + pb cookies. The browser knows no other endpoint", async () => {
    if (skipIfUnreachable()) return;
    const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({ username: PROBE_USERNAME, password: PROBE_PASSWORD }),
    });
    expect(res.status).toBe(200);
    const body = (await res.text().then((t) => extJsonParse(t))) as { success: boolean; user?: { username: string } };
    expect(body.success).toBe(true);
    expect(body.user?.username).toBe(PROBE_USERNAME);
    cookies = parseSetCookies(res);
    expect(cookies.pb_at).toBeTruthy();
    expect(cookies.pb_rt).toBeTruthy();
  });

  it("leg 2 — session usable direct: /auth/me answers this user's identity (decision-delegated verification)", async () => {
    if (skipIfUnreachable()) return;
    expect(cookies.pb_at).toBeTruthy();
    const res = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { Cookie: `pb_at=${cookies.pb_at}` },
    });
    expect(res.status).toBe(200);
    // Response shape pinned against the real handler (measured 2026-12-29):
    // identity lives in profile — the user_profiles master row.
    const body = (await res.text().then((t) => extJsonParse(t))) as { success: boolean; profile?: { idp_username: string; uuid: string } };
    expect(body.success).toBe(true);
    expect(body.profile?.idp_username).toBe(PROBE_USERNAME);
    expect(body.profile?.uuid).toBe(profileUuid);
  });

  it("leg 3 — the session token as a Bearer header validates: machine-plane uniformity", async () => {
    if (skipIfUnreachable()) return;
    expect(cookies.pb_at).toBeTruthy();
    const res = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${cookies.pb_at}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.text().then((t) => extJsonParse(t))) as { success: boolean; profile?: { idp_username: string } };
    expect(body.success).toBe(true);
    expect(body.profile?.idp_username).toBe(PROBE_USERNAME);
  });

  it("leg 4 — garbage cookie rejected: verification is real delegation, never pass-through", async () => {
    if (skipIfUnreachable()) return;
    const res = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { Cookie: "pb_at=garbage-not-a-real-token" },
    });
    expect(res.status).toBe(401);
  });

  it("leg 5 — unauthenticated authed-route: 401 JSON, never an HTML error page", async () => {
    if (skipIfUnreachable()) return;
    const res = await fetch(`${BASE_URL}/api/v1/auth/me`);
    expect(res.status).toBe(401);
    const contentType = res.headers.get("content-type") ?? "";
    expect(contentType).toContain("json");
  });

  it("leg 6 — revocation visible on the very next request (R-IAM-10 through the decision pipeline)", async () => {
    if (skipIfUnreachable()) return;
    // fresh session so the leg is self-contained
    const login = await fetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({ username: PROBE_USERNAME, password: PROBE_PASSWORD }),
    });
    expect(login.status).toBe(200);
    const fresh = parseSetCookies(login);
    const alive = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { Cookie: `pb_at=${fresh.pb_at}` },
    });
    expect(alive.status).toBe(200);
    // logout revokes server-side (measured E2.3)
    const logout = await fetch(`${BASE_URL}/api/v1/auth/logout`, {
      method: "POST",
      headers: { Cookie: `pb_at=${fresh.pb_at}` },
    });
    expect(logout.status).toBeLessThan(500);
    const after = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { Cookie: `pb_at=${fresh.pb_at}` },
    });
    expect(after.status).toBe(401);
  });

  it("leg 7 — public discovery without credentials answers 2xx", async () => {
    if (skipIfUnreachable()) return;
    const res = await fetch(`${BASE_URL}/api/v1/auth/config`);
    expect(res.status).toBeGreaterThanOrEqual(200);
    expect(res.status).toBeLessThan(400);
  });
});
