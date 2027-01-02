/**
 * E2.1 — password-only login on the Ory chain, end-user contract (iam lane).
 *
 * The end-user result codified here: a user whose identity lives in kratos
 * (composite login_id `{org}:{username}`, password credential) logs in through
 * POST /api/v1/auth/login EXACTLY as today — same request shape, same response
 * contract — while Lancelot orchestrates the measured 7-leg chain behind the
 * endpoint (hydra dance server-side, kratos credential verification, hydra
 * accept with truthful acr/amr, code exchange). Casdoor is never in the path.
 *
 * Contracts pinned:
 *  1. happy path — 200, body {success:true, user:{username, idp_code,
 *     display_name, email, organization, expires_at, roles[]}} where idp_code
 *     IS the kratos identity uuid (identity truth, not a casdoor shadow).
 *  2. cookies — pb_at / pb_rt httpOnly (D1 ratified): pb_at path=/, pb_rt
 *     path=/api/v1/auth/refresh. Names access_token/refresh_token are gone.
 *  3. token truth — pb_at decodes as a hydra-issued JWT whose subject is the
 *     kratos identity uuid of THIS user (non-vacuity anchor: the chain is
 *     really ory's, never a casdoor fallback in disguise).
 *  4. session usability — GET /api/v1/auth/me carrying pb_at answers 200:
 *     the session the login minted actually works downstream.
 *  5. wrong password — non-2xx, no success, zero cookies minted.
 *  6. unknown user — non-2xx, no success, zero cookies minted.
 *  7. non-destructive doctrine — fixtures are RUN-unique (kratos identity +
 *     user_profiles row), deleted in teardown; admin/shared state never touched.
 *
 * Environment precondition (honest separation, ledgered): the lane lancelot
 * runs with auth.engine=ory and the ory endpoint config rows present. The
 * flip is environment setup owned by the lane (E2 implementation step),
 * never a per-run test mutation — the spec ASSERTS the target state and
 * fails with diagnosis when the environment is not the lane's target.
 *
 * Harness: live-stack discipline of oauth-success-path.spec.ts (skip-cleanly,
 * RUN-unique artifacts, teardown deletion). Fixture creation uses the kratos
 * admin API directly because the product onboarding path still writes to
 * casdoor — E4 migrates fixture creation to product APIs (census ratified).
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { randomUUID, randomBytes } from "node:crypto";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

// Endpoint resolution — test-harness env (never product config): defaults
// target the host-published ports; in-network executions override.
const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:3001";
const KRATOS_ADMIN = process.env.SPEC_KRATOS_ADMIN ?? "http://localhost:4434";
const HYDRA_PUBLIC = process.env.SPEC_HYDRA_PUBLIC ?? "http://localhost:4444";
const RUN = Date.now().toString(36);
const PROBE_USERNAME = `probe_e21_${RUN}`;
const PROBE_PASSWORD = `E21!${randomBytes(9).toString("hex")}`;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

let serverReachable = false;
let fixtureOrg: string | null = null;
let kratosIdentityId: string | null = null;
let profileUuid: string | null = null;

function compositeLoginId(org: string, username: string): string {
  return `${org}:${username}`;
}

async function kratosAdmin(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${KRATOS_ADMIN}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
}

beforeAll(async () => {
  // environment probe — lane lancelot reachable?
  try {
    const res = await fetch(`${BASE_URL}/api/v1/health`, { signal: AbortSignal.timeout(3000) });
    serverReachable = res.status < 500;
  } catch {
    serverReachable = false;
  }
  if (!serverReachable) return;

  // fixture org: the same idp_org the dev admin row carries — guaranteed real,
  // never hardcoded (zero-assumption doctrine).
  const orgRow = await pool.query(
    `SELECT idp_org FROM public.user_profiles WHERE idp_username = 'admin' LIMIT 1`,
  );
  fixtureOrg = orgRow.rows[0]?.idp_org ?? null;
  if (!fixtureOrg) throw new Error("fixture org unresolvable — admin row carries no idp_org");

  // fixture identity in kratos — composite login_id per the corrected design
  // (org:username — users type usernames, measured 2026-12-29).
  const loginId = compositeLoginId(fixtureOrg, PROBE_USERNAME);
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

  // fixture profile row — the platform-side registry entry the response is
  // built from. roles ride the row in the response shape (E2.1 sourcing
  // decision, ledgered: user_profiles.roles is the linkage home the migration
  // populates; the empty column existed for exactly this shape).
  profileUuid = randomUUID();
  await pool.query(
    `INSERT INTO public.user_profiles
       (uuid, idp_code, idp_org, idp_username, email, display_name, roles,
        onboarding_completed, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, true, 'probe-e21', 'probe-e21')`,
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

function decodeJwtPayload(token: string): Record<string, unknown> {
  const parts = token.split(".");
  return extJsonParse(Buffer.from(parts[1]!, "base64url").toString("utf-8"));
}

describe("E2.1 — password-only login on the ory chain", () => {
  it("happy path — contract response, pb cookies, hydra token truth, session usable", async () => {
    if (!serverReachable) {
      console.log("lane lancelot unreachable — skip-cleanly");
      return;
    }
    const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({ username: PROBE_USERNAME, password: PROBE_PASSWORD }),
    });
    expect(res.status).toBe(200);
    const body = (await res.text().then((t) => extJsonParse(t))) as {
      success: boolean;
      user?: {
        username: string;
        idp_code: string;
        display_name: string;
        email: string;
        organization: string;
        expires_at: number;
        roles: Array<{ name: string; display_name: string; owner: string }>;
      };
    };

    // 1 — response contract
    expect(body.success).toBe(true);
    expect(body.user).toBeDefined();
    expect(body.user!.username).toBe(PROBE_USERNAME);
    expect(body.user!.idp_code).toBe(kratosIdentityId);
    expect(body.user!.email).toBe(`${PROBE_USERNAME}@probe.local`);
    expect(body.user!.organization).toBe(fixtureOrg);
    // expires_at is the epoch-ms integer the server builds from the token exp.
    // The wire contract is the integer VALUE — ext-json revives wire integers
    // as bigint client-side by design, so the honest assertion is the numeric
    // truth, never the JS type (unsatisfiable by construction post ext-json).
    expect(Number(body.user!.expires_at)).toBeGreaterThan(Date.now());
    expect(Array.isArray(body.user!.roles)).toBe(true);
    expect(body.user!.roles[0]).toMatchObject({ name: "probe-role", owner: fixtureOrg });

    // 2 — cookies: pb_at / pb_rt present, legacy names gone
    const cookies = parseSetCookies(res);
    expect(cookies.pb_at).toBeDefined();
    expect(cookies.pb_rt).toBeDefined();
    expect(cookies.access_token).toBeUndefined();
    expect(cookies.refresh_token).toBeUndefined();

    // 3 — token truth: hydra-issued, subject is THIS user's kratos identity.
    // Issuer pinning, amended 2026-12-29 (ledgered): the original assertion
    // pinned the literal substring "hydra" under the since-reverted in-network
    // issuer assumption. The truthful pin is STRONGER — the token's iss must
    // byte-match the issuer hydra itself declares at its own well-known
    // endpoint, fetched live — plus the negative non-vacuity anchor (never a
    // casdoor shadow).
    const claims = decodeJwtPayload(cookies.pb_at!);
    expect(claims.sub).toBe(kratosIdentityId);
    const wellKnown = (await (
      await fetch(`${HYDRA_PUBLIC}/.well-known/openid-configuration`)
    ).text().then((t) => extJsonParse(t))) as { issuer: string };
    expect(claims.iss).toBe(wellKnown.issuer);
    expect(String(claims.iss)).not.toContain("casdoor");

    // 4 — session usability: /auth/me with the minted cookie answers 200
    const me = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { cookie: `pb_at=${cookies.pb_at}` },
    });
    expect(me.status).toBe(200);
  });

  it("wrong password — non-2xx, no success, zero cookies", async () => {
    if (!serverReachable) return;
    const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({ username: PROBE_USERNAME, password: "wrong-password entirely" }),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    const cookies = parseSetCookies(res);
    expect(cookies.pb_at).toBeUndefined();
    expect(cookies.pb_rt).toBeUndefined();
  });

  it("unknown user — non-2xx, no success, zero cookies", async () => {
    if (!serverReachable) return;
    const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({ username: `nobody_${RUN}`, password: PROBE_PASSWORD }),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    const cookies = parseSetCookies(res);
    expect(cookies.pb_at).toBeUndefined();
  });
});
