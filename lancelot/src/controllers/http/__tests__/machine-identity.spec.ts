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
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:3001";
const KRATOS_ADMIN = process.env.SPEC_KRATOS_ADMIN ?? "http://localhost:4434";
const HYDRA_PUBLIC = process.env.SPEC_HYDRA_PUBLIC ?? "http://localhost:4444";
const HYDRA_ADMIN = process.env.SPEC_HYDRA_ADMIN ?? "http://localhost:4445";
const DATABASE_URL = process.env.DATABASE_URL;

const RUN = Date.now().toString(36);
const PROBE_USERNAME = `probe_r3_${RUN}`;
const PROBE_PASSWORD = `R3!${randomBytes(9).toString("hex")}`;
const MACHINE_NAME = `probe-machine-${RUN}`;
// R3.5-B — the canonical PrimeBrick resource-id: every composition-bound
// token must carry it since the strict enforcement. Mirrors the platform
// constant in machine-profile.service.ts (PRIMEBRICK_API_AUDIENCE).
const PRIMEBRICK_AUDIENCE = "https://api.primebrick.local";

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
  const body = (await res.text().then((t) => extJsonParse(t)).catch(() => null)) as { access_token?: string } | null;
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
    body: extJsonStringify({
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
  const identity = (await create.text().then((t) => extJsonParse(t))) as { id: string };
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
      extJsonStringify([{ name: "administrators", display_name: "Administrators", owner: fixtureOrg }]),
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
    body: extJsonStringify({ username: PROBE_USERNAME, password: PROBE_PASSWORD }),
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
      body: extJsonStringify({
        name: MACHINE_NAME,
        description: "R3 spec probe machine",
        permissions: ["customer.read.all"],
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.text().then((t) => extJsonParse(t))) as {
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
    const clientBody = (await client.text().then((t) => extJsonParse(t))) as {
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
    const { status, token } = await mintMachineToken(provisioned.client_id, provisioned.client_secret, PRIMEBRICK_AUDIENCE);
    expect(status).toBe(200);
    expect(token).toBeTruthy();

    const res = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.text().then((t) => extJsonParse(t))) as {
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
      body: extJsonStringify({
        client_id: alienClientId,
        client_secret: alienSecret,
        grant_types: ["client_credentials"],
        token_endpoint_auth_method: "client_secret_post",
        // audience-capable by construction: the token must pass the audience
        // enforcement so that what kills it is genuinely the registry gate —
        // the truth this leg exists to prove
        audience: [PRIMEBRICK_AUDIENCE],
      }),
    });
    expect(create.status).toBe(201);
    createdHydraClients.push(alienClientId);

    const { status, token } = await mintMachineToken(alienClientId, alienSecret, PRIMEBRICK_AUDIENCE);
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
    const current = (await getRes.text().then((t) => extJsonParse(t))) as { entity?: Record<string, unknown> } & Record<string, unknown>;
    const entity = (current.entity ?? current) as Record<string, unknown>;
    // platform write doctrine (measured in role-mappings.router.test.ts:
    // immutable keys in an update payload are a 400 contract violation —
    // presence alone, even same-value): the governed update carries ONLY
    // the written fields + the optimistic-concurrency version, never the
    // full read-back row.
    const put = await fetch(`${BASE_URL}/api/v1/entities/machine_profile/${provisioned.uuid}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${pbAt}` },
      body: extJsonStringify({ entity: { is_active: false, version: entity.version } }),
    });
    expect(put.status).toBe(200);

    const { status, token } = await mintMachineToken(provisioned.client_id, provisioned.client_secret, PRIMEBRICK_AUDIENCE);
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
    const rereadRaw = (await reread.text().then((t) => extJsonParse(t))) as { entity?: Record<string, unknown> } & Record<string, unknown>;
    const rereadEntity = rereadRaw.entity ?? rereadRaw;
    const restore = await fetch(`${BASE_URL}/api/v1/entities/machine_profile/${provisioned.uuid}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${pbAt}` },
      body: extJsonStringify({ entity: { is_active: true, version: rereadEntity.version } }),
    });
    // never fire-and-forget: a restore that fails leaves the machine dead and
    // every later leg silently tests a revoked machine — a misleading green.
    expect(restore.status).toBe(200);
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
      const payload = extJsonParse(Buffer.from(alienMint.token.split(".")[1], "base64url").toString("utf8")) as { aud?: string[] };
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
      body: extJsonStringify({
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
      body: extJsonStringify({ uuid: provisioned.uuid }),
    });
    expect(mint.status).toBe(200);
    const mintBody = (await mint.text().then((t) => extJsonParse(t))) as { success: boolean; static_key?: string };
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

  it("leg 8 — a machine's writes carry its NAME in the audit resolution, never the raw actor string (R3.6a)", async () => {
    if (skipIfUnreachable()) return;
    const pbAt = await loginAdmin();

    // provision a machine empowered to write its own registry row — the
    // direct-grant RBAC on the row, exactly the integrator shape.
    const res = await fetch(`${BASE_URL}/api/v1/actions/machine_provision`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${pbAt}` },
      body: extJsonStringify({
        name: `audit-writer-${RUN}`,
        permissions: ["machine_profile.read.single", "machine_profile.update.single"],
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.text().then((t) => extJsonParse(t))) as { machine?: { uuid: string; client_id: string; client_secret: string } };
    const m = body.machine!;
    createdMachineUuids.push(m.uuid);
    createdHydraClients.push(m.client_id);

    // the machine writes: updates its own description through the governed
    // entity surface — the write is audit-stamped updated_by = machine:<uuid>
    // by construction (session actor), no machine input can forge it.
    const { token } = await mintMachineToken(m.client_id, m.client_secret, PRIMEBRICK_AUDIENCE);
    const readBefore = await fetch(`${BASE_URL}/api/v1/entities/machine_profile/${m.uuid}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(readBefore.status).toBe(200);
    const beforeRaw = (await readBefore.text().then((t) => extJsonParse(t))) as { entity?: Record<string, unknown> } & Record<string, unknown>;
    const before = beforeRaw.entity ?? beforeRaw;
    const write = await fetch(`${BASE_URL}/api/v1/entities/machine_profile/${m.uuid}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: extJsonStringify({ entity: { description: "rewritten by the machine itself", version: before.version } }),
    });
    expect(write.status).toBe(200);

    // THE END-USER TRUTH — the operator reads the row and sees WHO wrote
    // by name: the machine's own name, never the raw machine:<uuid> string.
    const readAfter = await fetch(`${BASE_URL}/api/v1/entities/machine_profile/${m.uuid}`, {
      headers: { Authorization: `Bearer ${pbAt}` },
    });
    expect(readAfter.status).toBe(200);
    const afterRaw = (await readAfter.text().then((t) => extJsonParse(t))) as { entity?: Record<string, unknown> } & Record<string, unknown>;
    const after = afterRaw.entity ?? afterRaw;
    expect(after.updated_by).toBe(`machine:${m.uuid}`);
    expect(after.updated_by_name).toBe(`audit-writer-${RUN}`);
    expect(after.updated_by_ref_entity).toBe("machine_profile");
    expect(after.updated_by_ref_key).toBe(m.uuid);

    // and the audit trail surface resolves the same way — the operator
    // investigating the row's history reads the machine's name.
    const audit = await fetch(`${BASE_URL}/api/v1/entities/machine_profile/${m.uuid}/audit`, {
      headers: { Authorization: `Bearer ${pbAt}` },
    });
    expect(audit.status).toBe(200);
    const auditBody = (await audit.text().then((t) => extJsonParse(t))) as { data?: Array<Record<string, unknown>>; items?: Array<Record<string, unknown>> } & Record<string, unknown>;
    const auditRows = (auditBody.data ?? auditBody.items ?? auditBody.rows ?? []) as Array<Record<string, unknown>>;
    const machineWrites = auditRows.filter((r) => r.changed_by === `machine:${m.uuid}`);
    expect(machineWrites.length).toBeGreaterThan(0);
    expect(machineWrites[0].changed_by_display_name).toBe(`audit-writer-${RUN}`);
  });

  it("leg 9 — the platform audit repair: writes on a shared public entity land in the audit trail again, beside the entity (option A)", async () => {
    if (skipIfUnreachable()) return;
    const pbAt = await loginAdmin();

    // the end-user act: the operator governs a TEAM — a full-CRUD shared
    // public entity, the ordinary write of the people plane. Before the
    // repair this write left NO trace anywhere: the audit row died silently
    // because the resolution targeted system.teams_audit, which never existed.
    // (user_profile itself is read-only on the governed surface by design —
    // its lifecycle writes ride /api/v1/auth/users RPC endpoints; the team
    // surface is the honest full-CRUD shared-entity act.)
    const create = await fetch(`${BASE_URL}/api/v1/entities/team`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${pbAt}` },
      body: extJsonStringify({ entity: { code: `probe-team-${RUN}`, name: `Probe Team ${RUN}` } }),
    });
    expect(create.status).toBeLessThan(300);
    const createdRaw = (await create.text().then((t) => extJsonParse(t))) as { entity?: Record<string, unknown> } & Record<string, unknown>;
    const createdTeam = (createdRaw.entity ?? createdRaw) as { uuid: string; version: number };
    expect(createdTeam.uuid).toBeTruthy();
    try {
      const write = await fetch(`${BASE_URL}/api/v1/entities/team/${createdTeam.uuid}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${pbAt}` },
        body: extJsonStringify({ entity: { name: `Probe Team renamed ${RUN}`, version: createdTeam.version } }),
      });
      expect(write.status).toBe(200);

      // THE PHYSICAL TRUTH — the rows land beside the entity, in
      // public.teams_audit, where the platform's shared history lives. The
      // physical assertion is the sharpest proof of the repair: resolution
      // correct means the write physically EXISTS, never just a read that
      // stops crashing.
      const physical = await pool.query(
        `SELECT changed_by, action FROM public.teams_audit WHERE entity_uuid = $1 ORDER BY changed_at DESC`,
        [createdTeam.uuid],
      );
      expect(physical.rows.length).toBeGreaterThanOrEqual(2);
      expect(physical.rows.map((r: { action: string }) => r.action)).toContain("INSERT");
      expect(physical.rows.map((r: { action: string }) => r.action)).toContain("UPDATE");

      // and the audit surface answers — never the 500 of the broken era.
      const audit = await fetch(`${BASE_URL}/api/v1/entities/team/${createdTeam.uuid}/audit`, {
        headers: { Authorization: `Bearer ${pbAt}` },
      });
      expect(audit.status).toBe(200);
      const auditBody = (await audit.text().then((t) => extJsonParse(t))) as { data?: Array<Record<string, unknown>>; items?: Array<Record<string, unknown>> } & Record<string, unknown>;
      const auditRows = (auditBody.data ?? auditBody.items ?? auditBody.rows ?? []) as Array<Record<string, unknown>>;
      expect(auditRows.length).toBeGreaterThanOrEqual(2);
    } finally {
      // the probe team dies here — shared state never touched
      await pool.query(`DELETE FROM public.teams_audit WHERE entity_uuid = $1`, [createdTeam.uuid]).catch(() => {});
      await pool.query(`DELETE FROM public.teams WHERE uuid = $1`, [createdTeam.uuid]).catch(() => {});
    }
  });

  it("leg 10 — secret rotation: the old secret dies at once, the new one composes the same machine, identity untouched (R3.4)", async () => {
    if (skipIfUnreachable()) return;
    const pbAt = await loginAdmin();

    // provision a rotation candidate — the machine exists before the act,
    // exactly like production: rotation is maintenance, never birth.
    const res = await fetch(`${BASE_URL}/api/v1/actions/machine_provision`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${pbAt}` },
      body: extJsonStringify({
        name: `rotation-candidate-${RUN}`,
        permissions: ["machine_profile.read.single"],
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.text().then((t) => extJsonParse(t))) as { machine?: { uuid: string; client_id: string; client_secret: string } };
    const m = body.machine!;
    createdMachineUuids.push(m.uuid);
    createdHydraClients.push(m.client_id);

    // pre-condition: the original secret composes identity — the machine is alive
    const preMint = await mintMachineToken(m.client_id, m.client_secret, PRIMEBRICK_AUDIENCE);
    expect(preMint.status).toBe(200);

    // THE OPERATOR ACT — one governed call rotates the strong credential
    const rotate = await fetch(`${BASE_URL}/api/v1/actions/machine_rotate_secret`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${pbAt}` },
      body: extJsonStringify({ uuid: m.uuid }),
    });
    expect(rotate.status).toBe(200);
    const rotateBody = (await rotate.text().then((t) => extJsonParse(t))) as { success?: boolean; client_secret?: string };
    expect(rotateBody.success).toBe(true);
    // truth 1 — the new secret is shown once, and it is NOT the old one
    expect(rotateBody.client_secret).toBeTruthy();
    expect(rotateBody.client_secret).not.toBe(m.client_secret);

    // truth 2 — the old secret is dead IMMEDIATELY (compromise containment
    // is the whole point of the act — a dead secret that still mints is no rotation)
    const mintOld = await mintMachineToken(m.client_id, m.client_secret, PRIMEBRICK_AUDIENCE);
    expect(mintOld.status).not.toBe(200);

    // truth 3 — the new secret mints and composes the machine BY NAME —
    // the identity survives the rotation untouched
    const mintNew = await mintMachineToken(m.client_id, rotateBody.client_secret!, PRIMEBRICK_AUDIENCE);
    expect(mintNew.status).toBe(200);
    const me = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${mintNew.token}` },
    });
    expect(me.status).toBe(200);
    const meBody = (await me.text().then((t) => extJsonParse(t))) as {
      success: boolean;
      profile?: { uuid?: string; display_name?: string | null } | null;
    };
    expect(meBody.profile?.uuid).toBe(m.uuid);
    expect(meBody.profile?.display_name).toBe(`rotation-candidate-${RUN}`);

    // truth 4 — the machine is the SAME: uuid and client_id immutable —
    // rotation is never rebirth (the audit trail and actor string stay continuous)
    const row = await pool.query(
      `SELECT hydra_client_id, is_active FROM public.machine_profiles WHERE uuid = $1`,
      [m.uuid],
    );
    expect(row.rows[0].hydra_client_id).toBe(m.client_id);
    expect(row.rows[0].is_active).toBe(true);

    // truth 5 — the secret is never retrievable again: the rotation response
    // was the one and only disclosure (the registry carries no secret material)
    const read = await fetch(`${BASE_URL}/api/v1/entities/machine_profile/${m.uuid}`, {
      headers: { Authorization: `Bearer ${pbAt}` },
    });
    const text = await read.text();
    expect(text).not.toContain(rotateBody.client_secret!);

    // truth 6 — governed failure: rotating a machine that does not exist
    // is a governed error, never a secret emitted into the void
    const rotateGhost = await fetch(`${BASE_URL}/api/v1/actions/machine_rotate_secret`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${pbAt}` },
      body: extJsonStringify({ uuid: randomUUID() }),
    });
    expect(rotateGhost.status).toBeGreaterThanOrEqual(400);
    expect(rotateGhost.status).toBeLessThan(500);
  });

  it("leg 11 — strict audience enforcement: a machine token WITHOUT the resource binding dies, the bound one lives (R3.5-B)", async () => {
    if (skipIfUnreachable()) return;
    if (!provisioned) return;

    // the negative truth — the integrator who forgets the audience parameter
    // mints a hydra-valid token that the platform refuses: enforcement is
    // intrinsic in Lancelot (R-IAM-7), never delegated to the edge
    const unbound = await mintMachineToken(provisioned.client_id, provisioned.client_secret);
    expect(unbound.status).toBe(200);
    expect(unbound.token).toBeTruthy();
    const dead = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${unbound.token}` },
    });
    expect(dead.status).toBe(401);

    // the positive truth — the same machine, same secret, one parameter more:
    // the bound token composes the machine identity by name
    const bound = await mintMachineToken(provisioned.client_id, provisioned.client_secret, PRIMEBRICK_AUDIENCE);
    expect(bound.status).toBe(200);
    const alive = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${bound.token}` },
    });
    expect(alive.status).toBe(200);
    const body = (await alive.text().then((t) => extJsonParse(t))) as { profile?: { display_name?: string | null } | null };
    expect(body.profile?.display_name).toBe(MACHINE_NAME);
  });

  it("leg 12 — the people plane emits bound tokens: the browser login carries the canonical audience and keeps composing (R3.5-B)", async () => {
    if (skipIfUnreachable()) return;

    // the person login through the real chain — the emission-side half of
    // the strict design: consent injection binds every person token to the
    // canonical resource transparently, the user never knows
    const pbAt = await loginAdmin();

    // the token physically carries the audience — verified at the issuer,
    // never inferred from behavior downstream
    const introspect = await hydraAdmin("/oauth2/introspect", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: pbAt }).toString(),
    });
    const intro = (await introspect.text().then((t) => extJsonParse(t))) as { active?: boolean; aud?: string[] };
    expect(intro.active).toBe(true);
    expect(intro.aud ?? []).toContain(PRIMEBRICK_AUDIENCE);

    // and the composition keeps working — the people plane is untouched in
    // practice: same login, same me, zero friction for the user
    const me = await fetch(`${BASE_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${pbAt}` },
    });
    expect(me.status).toBe(200);
  });
});
