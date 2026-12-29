/**
 * R3 — the MACHINE identity plane, end-user contract
 * (iam lane — design ratified 2026-12-29 in iam-ory-replaces-casdoor.md
 * "DESIGN R3 DEFINITIVO", decisions index: machine_profiles table,
 * namespaced machine:<uuid> actor, pre-registered never JIT).
 *
 * What this codifies — the truths an operator/integrator can observe:
 *
 *  1. PROVISIONING IS AN ORCHESTRATED ACT, never a CRUD insert: the admin
 *     calls POST /api/v1/actions/machine_provision and receives, ONCE, the
 *     client_secret. Behind that single act: a hydra client (client_credentials
 *     grant, audience restricted, metadata binding) AND the machine_profiles
 *     row — the machine twin of user_profiles.
 *  2. A REGISTERED machine is recognized BY NAME: client_credentials token
 *     → GET /api/v1/auth/me answers 200 carrying the machine identity —
 *     and NO user_profiles row is ever materialized for it.
 *  3. An UNREGISTERED machine (a hydra client existing without a registry
 *     row — hand-crafted, orphaned, never provisioned) is REJECTED 401 even
 *     with a hydra-valid token, and the ghost is impossible: zero rows in
 *     user_profiles carry its subject.
 *  4. REVOCATION bites on the next request: is_active=false → 401.
 *  5. ALIEN AUDIENCE dies at the frontier: a token minted for another
 *     resource never authenticates here. (Provisioned machines cannot even
 *     mint one — hydra rejects the grant; hand-crafted clients carrying an
 *     alien audience die at Lancelot's semantic enforcement, R-IAM-7.)
 *  6. FORGED/expired credentials die — the negative frontier, machine class.
 *  7. THE STATIC KEY is a webhook-only credential: minted once as pbk_…,
 *     stored as hash-only, actor resolves machine:<uuid> — and the same key
 *     presented at the user/machine API frontier is NEVER accepted.
 *     (The positive webhook chain kay→herald lives outside this lane's
 *     fleet — its leg is pinned in the services' own surface; what this
 *     spec pins is the mint contract and the frontier rejection.)
 *  8. The people plane is byte-invariant: the R1 edge-frontier spec is the
 *     regression harness — it runs green unchanged beside this file.
 *
 * Network/topology notes identical to edge-frontier.spec.ts: the spec
 * connects ONLY to lancelot-iam (localhost:3001) for the API plane; hydra
 * is reached directly ONLY for the end-user act a machine integrator
 * performs in reality (the token endpoint — that IS the real machine UX)
 * and for fixture administration (hydra admin — creating the unregistered
 * hand-crafted client of leg 3/5, exactly what its name says).
 *
 * Fixture doctrine: RUN-unique everything (kratos identity, user_profiles
 * row, machine rows, hydra clients), teardown deletion, shared state never
 * touched. The probe admin carries the real `administrators` role — the
 * operator act is genuinely admin-shaped, never a backdoor.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { randomUUID, randomBytes } from "node:crypto";

const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:3001";
const KRATOS_ADMIN = process.env.SPEC_KRATOS_ADMIN ?? "http://localhost:4434";
const HYDRA_PUBLIC = process.env.SPEC_HYDRA_PUBLIC ?? "http://localhost:4444";
const HYDRA_ADMIN = process.env.SPEC_HYDRA_ADMIN ?? "http://localhost:4445";
const DATABASE_URL = process.env.DATABASE_URL;

const RUN = Date.now().toString(36);
const PROBE_USERNAME = `probe_r3_${RUN}`;
const PROBE_PASSWORD = `R3!${randomBytes(9).toString("hex")}`;
const MACHINE_NAME = `probe-machine-${RUN}`;

let laneReachable = false;
let kratosIdentityId: string | null = null;
let profileUuid: string | null = null;
let pool: Pool;

// Machine-plane fixture state — every row/client created here dies in teardown.
const createdHydraClients: string[] = [];
const createdMachineUuids: string[] = [];

async function kratosAdmin(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${KRATOS_ADMIN}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
}

async function hydraAdmin(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${HYDRA_ADMIN}/admin${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
}

function parseSetCookies(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  for (const header of res.headers.getSetCookie()) {
    const [pair] = header.split(";");
    const idx = pair.indexOf("=");
    out[pair.slice(0, idx).trim()] = pair.slice(idx + 1);
  }
  return out;
}

/** The end-user act a machine integrator performs, verbatim: the token endpoint. */
async function mintMachineToken(clientId: string, clientSecret: string, audience?: string): Promise<{ status: number; token: string | null }> {
  const res = await fetch(`${HYDRA_PUBLIC}/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
      ...(audience ? { audience } : {}),
    }).toString(),
  });
  const body = (await res.json().catch(() => null)) as { access_token?: string } | null;
  return { status: res.status, token: body?.access_token ?? null };
}

beforeAll(async () => {
  try {
    const res = await fetch(`${BASE_URL}/api/v1/health`, { signal: AbortSignal.timeout(3000) });
    laneReachable = res.status < 500;
  } catch {
    laneReachable = false;
  }
  if (!laneReachable) return;
  if (!DATABASE_URL) throw new Error("DATABASE_URL required for fixtures");
  pool = new Pool({ connectionString: DATABASE_URL });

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
        name: { first: "ProbeR3", last: RUN },
      },
      credentials: { password: { config: { password: PROBE_PASSWORD } } },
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
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, true, 'probe-r3', 'probe-r3')`,
    [
      profileUuid,
      kratosIdentityId,
      fixtureOrg,
      PROBE_USERNAME,
      `${PROBE_USERNAME}@probe.local`,
      `ProbeR3 ${RUN}`,
      // the real admin role — the operator act is genuinely admin-shaped
      JSON.stringify([{ name: "administrators", display_name: "Administrators", owner: fixtureOrg }]),
    ],
  );
});

afterAll(async () => {
  for (const clientId of createdHydraClients) {
    await hydraAdmin(`/clients/${encodeURIComponent(clientId)}`, { method: "DELETE" }).catch(() => {});
  }
  if (pool) {
    // anti-residue: while the ghost defect lives (RED era), a run of this very
    // spec materializes JIT ghost rows keyed by the probe client ids — they are
    // this run's own residue and die here. Post-GREEN the deletion is a no-op
    // by construction (the composition never JITs machines anymore).
    for (const clientId of createdHydraClients) {
      await pool.query(
        `DELETE FROM public.user_profiles WHERE idp_code = $1 AND idp_username IS NULL AND email IS NULL`,
        [clientId],
      ).catch(() => {});
    }
    for (const uuid of createdMachineUuids) {
      await pool.query(`DELETE FROM public.machine_profiles WHERE uuid = $1`, [uuid]).catch(() => {});
    }
    if (profileUuid) {
      await pool.query(`DELETE FROM public.user_profiles WHERE uuid = $1`, [profileUuid]).catch(() => {});
    }
    await pool.end().catch(() => {});
  }
  if (kratosIdentityId) {
    await kratosAdmin(`/identities/${kratosIdentityId}`, { method: "DELETE" }).catch(() => {});
  }
});

function skipIfUnreachable(): boolean {
  if (!laneReachable) {
    console.log("lane unreachable — skip-cleanly");
    return true;
  }
  return false;
}

/** Login the probe admin through the real chain — returns the pb_at session token. */
async function loginAdmin(): Promise<string> {
  const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: PROBE_USERNAME, password: PROBE_PASSWORD }),
  });
  expect(res.status).toBe(200);
  const cookies = parseSetCookies(res);
  expect(cookies.pb_at).toBeTruthy();
  return cookies.pb_at;
}

describe("R3 — the machine identity plane, end-user contract", () => {
  // Shared state across the sequential journey legs: one provisioned machine
  // lives through legs 1→4 exactly as an operator's machine would.
  let provisioned: { uuid: string; client_id: string; client_secret: string } | null = null;

  it("leg 1 — provisioning is an orchestrated act: one call → row + hydra client + secret shown once", async () => {
    if (skipIfUnreachable()) return;
    const pbAt = await loginAdmin();
    const res = await fetch(`${BASE_URL}/api/v1/actions/machine_provision`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${pbAt}` },
      body: JSON.stringify({
        name: MACHINE_NAME,
        description: "R3 spec probe machine",
        permissions: ["customer.read.all"],
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      machine?: { uuid: string; client_id: string; client_secret?: string };
    };
    expect(body.success).toBe(true);
    expect(body.machine?.uuid).toBeTruthy();
    expect(body.machine?.client_id).toBeTruthy();
    // the secret is shown ONCE here — it is never retrievable again (leg 1b)
    expect(body.machine?.client_secret).toBeTruthy();
    provisioned = {
      uuid: body.machine!.uuid,
      client_id: body.machine!.client_id,
      client_secret: body.machine!.client_secret!,
    };
    createdMachineUuids.push(provisioned.uuid);
    createdHydraClients.push(provisioned.client_id);

    // the twin row exists with the binding — the registry is the master record
    const row = await pool.query(
      `SELECT name, hydra_client_id, is_active, permissions FROM public.machine_profiles WHERE uuid = $1`,
      [provisioned.uuid],
    );
    expect(row.rows.length).toBe(1);
    expect(row.rows[0].name).toBe(MACHINE_NAME);
    expect(row.rows[0].hydra_client_id).toBe(provisioned.client_id);
    expect(row.rows[0].is_active).toBe(true);

    // the hydra client carries the binding back + the audience restriction —
    // issuance-side truth: provisioned machines can only mint for PrimeBrick
    const client = await hydraAdmin(`/clients/${encodeURIComponent(provisioned.client_id)}`);
    expect(client.status).toBe(200);
    const clientBody = (await client.json()) as {
      grant_types: string[];
      audience?: string[];
      metadata?: Record<string, unknown>;
    };
    expect(clientBody.grant_types).toContain("client_credentials");
    expect(clientBody.metadata?.primebrick_machine_uuid).toBe(provisioned.uuid);
    expect((clientBody.audience ?? []).length).toBeGreaterThan(0);
  });

  it("leg 1b — the secret is never retrievable again: the registry exposes no secret material", async () => {
    if (skipIfUnreachable()) return;
    if (!provisioned) return;
    const pbAt = await loginAdmin();
    const res = await fetch(`${BASE_URL}/api/v1/entities/machine_profile/${provisioned.uuid}`, {
      headers: { Authorization: `Bearer ${pbAt}` },
    });
    // the entity surface exists (admin reads the registry) but carries no secret
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(provisioned.client_secret);
  });

  it("leg 2 — a registered machine is recognized BY NAME, and no ghost user is born", async () => {
    if (skipIfUnreachable()) return;
    if (!provisioned) return;
    const { status, token } = await mintMachineToken(provisioned.client_id, provisioned.client_secret);
    expect(status).toBe(200);
    expect(token).toBeTruthy();

    const res = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      profile?: { uuid?: string; display_name?: string | null } | null;
    };
    expect(body.success).toBe(true);
    // recognized BY NAME — the registry row speaks, never a synthesized ghost
    expect(body.profile?.uuid).toBe(provisioned.uuid);
    expect(body.profile?.display_name).toBe(MACHINE_NAME);

    // the anti-ghost proof at the database truth level: the machine subject
    // is the client_id (measured contract) — no user_profiles row may carry it
    const ghost = await pool.query(
      `SELECT count(*)::int AS n FROM public.user_profiles WHERE idp_code = $1`,
      [provisioned.client_id],
    );
    expect(ghost.rows[0].n).toBe(0);
  });

  it("leg 3 — an unregistered machine is REJECTED even with a hydra-valid token, and no ghost is born", async () => {
    if (skipIfUnreachable()) return;
    // the hand-crafted client: exists in hydra, has NO registry row — exactly
    // what an orphaned/misconfigured/attacker-planted client looks like
    const alienClientId = `unregistered-${RUN}`;
    const alienSecret = `s-${randomBytes(12).toString("hex")}`;
    const create = await hydraAdmin("/clients", {
      method: "POST",
      body: JSON.stringify({
        client_id: alienClientId,
        client_secret: alienSecret,
        grant_types: ["client_credentials"],
        token_endpoint_auth_method: "client_secret_post",
      }),
    });
    expect(create.status).toBe(201);
    createdHydraClients.push(alienClientId);

    const { status, token } = await mintMachineToken(alienClientId, alienSecret);
    expect(status).toBe(200);
    expect(token).toBeTruthy();

    const res = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    // fail-closed: never JIT, never a synthesized identity
    expect(res.status).toBe(401);

    const ghost = await pool.query(
      `SELECT count(*)::int AS n FROM public.user_profiles WHERE idp_code = $1`,
      [alienClientId],
    );
    expect(ghost.rows[0].n).toBe(0);
  });

  it("leg 4 — revocation bites on the very next request", async () => {
    if (skipIfUnreachable()) return;
    if (!provisioned) return;
    const pbAt = await loginAdmin();

    // the operator act: revoke through the governed entity surface
    const getRes = await fetch(`${BASE_URL}/api/v1/entities/machine_profile/${provisioned.uuid}`, {
      headers: { Authorization: `Bearer ${pbAt}` },
    });
    expect(getRes.status).toBe(200);
    const current = (await getRes.json()) as { entity?: Record<string, unknown> } & Record<string, unknown>;
    const entity = (current.entity ?? current) as Record<string, unknown>;
    // platform write doctrine (measured in role-mappings.router.test.ts:
    // immutable keys in an update payload are a 400 contract violation —
    // presence alone, even same-value): the governed update carries ONLY
    // the written fields + the optimistic-concurrency version, never the
    // full read-back row.
    const put = await fetch(`${BASE_URL}/api/v1/entities/machine_profile/${provisioned.uuid}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${pbAt}` },
      body: JSON.stringify({ entity: { is_active: false, version: entity.version } }),
    });
    expect(put.status).toBe(200);

    const { status, token } = await mintMachineToken(provisioned.client_id, provisioned.client_secret);
    expect(status).toBe(200);
    const res = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(401);

    // restore — subsequent legs need the machine alive. The version moved
    // with the revoke write: re-read the row for the current guard value.
    const reread = await fetch(`${BASE_URL}/api/v1/entities/machine_profile/${provisioned.uuid}`, {
      headers: { Authorization: `Bearer ${pbAt}` },
    });
    const rereadEntity = ((await reread.json()) as { entity?: Record<string, unknown> }).entity ?? {};
    await fetch(`${BASE_URL}/api/v1/entities/machine_profile/${provisioned.uuid}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${pbAt}` },
      body: JSON.stringify({ entity: { is_active: true, version: rereadEntity.version } }),
    });
  });

  it("leg 5 — alien audience dies: provisioned machines cannot mint it, hand-crafted alien tokens die at Lancelot", async () => {
    if (skipIfUnreachable()) return;
    if (!provisioned) return;

    // issuance-side: the provisioned client is audience-restricted — hydra
    // itself refuses the alien grant (defense layer one, at the issuer)
    const alienMint = await mintMachineToken(
      provisioned.client_id,
      provisioned.client_secret,
      "https://evil.example.com/api",
    );
    if (alienMint.status === 200 && alienMint.token) {
      // tolerated degradation: granted but stripped — the token must NOT carry evil
      const payload = JSON.parse(Buffer.from(alienMint.token.split(".")[1], "base64url").toString("utf8")) as { aud?: string[] };
      const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
      expect(aud.some((a) => String(a).includes("evil"))).toBe(false);
    } else {
      expect([400, 401]).toContain(alienMint.status);
    }

    // enforcement-side: a hand-crafted client whose allowlist IS alien mints
    // happily at hydra — and dies at Lancelot's semantic enforcement (R-IAM-7)
    const alienClientId = `alien-aud-${RUN}`;
    const alienSecret = `s-${randomBytes(12).toString("hex")}`;
    const create = await hydraAdmin("/clients", {
      method: "POST",
      body: JSON.stringify({
        client_id: alienClientId,
        client_secret: alienSecret,
        grant_types: ["client_credentials"],
        token_endpoint_auth_method: "client_secret_post",
        audience: ["https://evil.example.com/api"],
      }),
    });
    expect(create.status).toBe(201);
    createdHydraClients.push(alienClientId);
    const alienToken = await mintMachineToken(alienClientId, alienSecret, "https://evil.example.com/api");
    expect(alienToken.status).toBe(200);

    const res = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${alienToken.token}` },
    });
    expect([401, 403]).toContain(res.status);
  });

  it("leg 6 — forged and garbage machine credentials die at the frontier", async () => {
    if (skipIfUnreachable()) return;
    const forged = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { Authorization: "Bearer forged.garbage.token" },
    });
    expect(forged.status).toBe(401);

    // wrong secret: hydra itself refuses the mint — the credential never exists
    if (provisioned) {
      const bad = await mintMachineToken(provisioned.client_id, "wrong-secret-never-valid");
      expect(bad.status).toBeGreaterThanOrEqual(400);
      expect(bad.token).toBeNull();
    }
  });

  it("leg 7 — the static key mints once as pbk_, stores hash-only, and is NEVER accepted at the API frontier", async () => {
    if (skipIfUnreachable()) return;
    if (!provisioned) return;
    const pbAt = await loginAdmin();

    const mint = await fetch(`${BASE_URL}/api/v1/actions/machine_mint_static_key`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${pbAt}` },
      body: JSON.stringify({ uuid: provisioned.uuid }),
    });
    expect(mint.status).toBe(200);
    const mintBody = (await mint.json()) as { success: boolean; static_key?: string };
    expect(mintBody.success).toBe(true);
    expect(mintBody.static_key).toBeTruthy();
    expect(mintBody.static_key!.startsWith("pbk_")).toBe(true);

    // hash-only storage: the row carries the hash, never the key material
    const row = await pool.query(
      `SELECT static_key_hash, static_key_prefix FROM public.machine_profiles WHERE uuid = $1`,
      [provisioned.uuid],
    );
    expect(row.rows[0].static_key_hash).toBeTruthy();
    expect(row.rows[0].static_key_prefix).toBe(mintBody.static_key!.slice(0, 12));
    expect(row.rows[0].static_key_hash).not.toBe(mintBody.static_key);

    // the surface-binding law, machine-negative proof at the frontier:
    // the static key presented as a Bearer credential at the user/machine API
    // boundary is NEVER authenticated — it is a webhook-only credential
    const asBearer = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${mintBody.static_key}` },
    });
    expect(asBearer.status).toBe(401);
    const asApiKey = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { Authorization: `ApiKey ${mintBody.static_key}` },
    });
    expect(asApiKey.status).toBe(401);

    // never retrievable again — the entity surface exposes no key material
    const read = await fetch(`${BASE_URL}/api/v1/entities/machine_profile/${provisioned.uuid}`, {
      headers: { Authorization: `Bearer ${pbAt}` },
    });
    const text = await read.text();
    expect(text).not.toContain(mintBody.static_key!);
  });
});
