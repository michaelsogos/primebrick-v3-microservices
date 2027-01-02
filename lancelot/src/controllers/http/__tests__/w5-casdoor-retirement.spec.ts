/**
 * W5 — casdoor physical death, end-user contract (iam lane).
 *
 * The end-user result codified here: the platform's user-facing identity
 * surface works in an environment where casdoor DOES NOT EXIST — not
 * "casdoor unreachable but configured", not "engine flipped": the container
 * is gone and nothing in the product remembers it was ever there.
 *
 * Contracts pinned:
 *  0. environment anchor — nothing in the network answers at the casdoor
 *     service name: the retirement is physical, never a config posture.
 *  1. health — GET /api/v1/health reports idp.ok=true with type "Ory":
 *     the platform's identity probe measures the living engine (hydra+kratos
 *     admin planes), never the dead one.
 *  2. login — a kratos-backed user logs in: 200 success, idp_code IS the
 *     kratos identity uuid.
 *  3. session — GET /api/v1/auth/me with the minted session answers 200.
 *  4. self-service profile update — PATCH /api/v1/auth/me with display_name +
 *     avatar fields answers 200. This path was fail-closed on a casdoor sync
 *     (502 CASDOOR_SYNC_FAILED) before the excision: passing here with casdoor
 *     physically absent is the non-vacuity heart of the spec.
 *  5. email self-service update — PATCH /me with a new email answers 200 AND
 *     the kratos identity traits carry the new email (recovery-critical
 *     continuity: kratos recovery keys on the trait, W4 keys on it).
 *  6. username availability — the check endpoint answers available:false for
 *     a taken username and available:true for a free one, backed by kratos
 *     truth (the casdoor lookup died with the provider).
 *
 * Harness: live-stack discipline — RUN-unique fixtures, teardown deletion,
 * skip-cleanly when the lane service is unreachable.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { randomBytes } from "node:crypto";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";
import { newUuidV7 } from "@primebrick/dal-pg";

const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:3001";
const KRATOS_ADMIN = process.env.SPEC_KRATOS_ADMIN ?? "http://localhost:4434";
const RUN = Date.now().toString(36);
const PROBE_USERNAME = `probe_w5_${RUN}`;
const PROBE_PASSWORD = `W5!${randomBytes(9).toString("hex")}`;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

let serverReachable = false;
let fixtureOrg: string | null = null;
let kratosIdentityId: string | null = null;
let profileUuid: string | null = null;
let pbAt: string | null = null;

function parseSetCookies(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  const rows = (res.headers as any).getSetCookie?.() ?? [];
  for (const row of rows) {
    const [pair] = row.split(";");
    const idx = pair.indexOf("=");
    out[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
  }
  return out;
}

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

  // fixture org — the first tenant row, same anchoring as the sibling specs
  const orgRow = await pool.query(`SELECT idp_org FROM public.user_profiles WHERE idp_username = 'admin' LIMIT 1`);
  fixtureOrg = orgRow.rows[0]?.idp_org ?? null;
  if (!fixtureOrg) throw new Error("fixture org unresolvable — admin row carries no idp_org");

  // fixture identity in kratos + local profile row (W0 harness shape)
  const loginId = `${fixtureOrg}:${PROBE_USERNAME}`;
  const createRes = await kratosAdmin(`/identities`, {
    method: "POST",
    body: extJsonStringify({
      schema_id: "default",
      traits: {
        login_id: loginId,
        email: `${PROBE_USERNAME}@probe.local`,
        org_code: fixtureOrg,
        name: { first: "W5", last: "Probe" },
      },
      credentials: { password: { config: { password: PROBE_PASSWORD } } },
    }),
  });
  if (!createRes.ok) throw new Error(`kratos fixture creation failed: ${createRes.status} ${await createRes.text()}`);
  const identity = extJsonParse(await createRes.text()) as { id: string };
  kratosIdentityId = identity.id;

  const profileRes = await pool.query(
    `insert into public.user_profiles (uuid, idp_code, idp_org, idp_username, display_name, email, roles, onboarding_completed, created_by, updated_by)
     values ($7, $1, $2, $3, $4, $5, $6::jsonb, true, 'spec-w5', 'spec-w5')
     returning uuid`,
    [
      kratosIdentityId,
      fixtureOrg,
      PROBE_USERNAME,
      "W5 Probe",
      `${PROBE_USERNAME}@probe.local`,
      extJsonStringify([{ name: "administrators", display_name: "administrators", owner: fixtureOrg }]),
      newUuidV7(),
    ],
  );
  profileUuid = profileRes.rows[0].uuid;
}, 60000);

afterAll(async () => {
  if (profileUuid) {
    await pool.query(`delete from public.user_profiles where uuid = $1`, [profileUuid]).catch(() => {});
  }
  if (kratosIdentityId) {
    await kratosAdmin(`/admin/identities/${kratosIdentityId}`, { method: "DELETE" }).catch(() => {});
  }
  await pool.end();
});

describe("W5 — casdoor physical death, end-user contract", () => {
  it("leg 0 — environment anchor: nothing answers at the casdoor service name", async () => {
    if (!serverReachable) return;
    // DNS resolution failure OR connection refusal are both proofs — what
    // matters is the absence of a casdoor HTTP service in the mesh.
    let answered = false;
    try {
      const res = await fetch(`http://casdoor:8000/api/get-version-info`, { signal: AbortSignal.timeout(2500) });
      answered = res.status > 0;
    } catch {
      answered = false;
    }
    expect(answered, "a casdoor service answered — the retirement is not physical").toBe(false);
  });

  it("leg 1 — health reports the living engine: idp.ok=true type Ory", async () => {
    if (!serverReachable) return;
    const res = await fetch(`${BASE_URL}/api/v1/health`);
    expect(res.status).toBe(200);
    const body = extJsonParse(await res.text()) as any;
    expect(body.checks.idp.ok).toBe(true);
    expect(body.checks.idp.type).toBe("Ory");
  });

  it("leg 2 — login: kratos-backed user, 200 success, idp_code IS the kratos uuid", async () => {
    if (!serverReachable) return;
    const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({ username: PROBE_USERNAME, password: PROBE_PASSWORD }),
    });
    expect(res.status).toBe(200);
    const body = extJsonParse(await res.text()) as any;
    expect(body.success).toBe(true);
    expect(body.user.idp_code).toBe(kratosIdentityId);
    const cookies = parseSetCookies(res);
    expect(cookies.pb_at).toBeTruthy();
    pbAt = cookies.pb_at!;
  }, 30000);

  it("leg 3 — the minted session works downstream: GET /me 200", async (ctx) => {
    if (!serverReachable || !pbAt) return ctx.skip();
    const res = await fetch(`${BASE_URL}/api/v1/auth/me`, { headers: { cookie: `pb_at=${pbAt}` } });
    expect(res.status).toBe(200);
  });

  it("leg 4 — self-service profile update answers 200 (the path that was fail-closed on casdoor)", async (ctx) => {
    if (!serverReachable || !pbAt) return ctx.skip();
    const res = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: `pb_at=${pbAt}` },
      body: extJsonStringify({ display_name: "W5 Probe Renamed", avatar_color: "#0284c7", avatar_initials: "W5" }),
    });
    expect(res.status).toBe(200);
    const body = extJsonParse(await res.text()) as any;
    expect(body.profile.display_name).toBe("W5 Probe Renamed");
  });

  it("leg 5 — email self-service update propagates to the kratos traits (recovery-critical)", async (ctx) => {
    if (!serverReachable || !pbAt) return ctx.skip();
    const newEmail = `w5-renamed-${RUN}@probe.local`;
    const res = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: `pb_at=${pbAt}` },
      body: extJsonStringify({ email: newEmail }),
    });
    expect(res.status).toBe(200);
    // kratos truth — the identity traits carry the new email
    const idRes = await kratosAdmin(`/admin/identities/${kratosIdentityId}`);
    expect(idRes.status).toBe(200);
    const identity = extJsonParse(await idRes.text()) as any;
    expect(identity.traits.email).toBe(newEmail);
  });

  it("leg 6 — username availability: taken=false, free=true (kratos-backed)", async (ctx) => {
    if (!serverReachable || !pbAt) return ctx.skip();
    const taken = await fetch(
      `${BASE_URL}/api/v1/auth/users/check-username?username=${PROBE_USERNAME}&idp_org=${fixtureOrg}`,
      { headers: { cookie: `pb_at=${pbAt}` } },
    );
    expect(taken.status).toBe(200);
    const takenBody = extJsonParse(await taken.text()) as any;
    expect(takenBody.available).toBe(false);

    const free = await fetch(
      `${BASE_URL}/api/v1/auth/users/check-username?username=definitely_free_${RUN}&idp_org=${fixtureOrg}`,
      { headers: { cookie: `pb_at=${pbAt}` } },
    );
    expect(free.status).toBe(200);
    const freeBody = extJsonParse(await free.text()) as any;
    expect(freeBody.available).toBe(true);
  });
});
