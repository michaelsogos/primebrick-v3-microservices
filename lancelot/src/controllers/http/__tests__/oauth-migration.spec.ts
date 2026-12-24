/**
 * S5 migration contract — oauth/dcr surface onto the SDK factory
 * (security-auth-bruteforce-hardening, slice S5 / Turn 9b). LIVE-STACK spec
 * on :3001, same skip-cleanly discipline as credentialed-migration.spec.ts.
 *
 * Routes under migration (5): POST /mcp/oauth/token, POST /mcp/oauth/register,
 * DELETE /mcp/oauth/register/:clientId, GET /mcp/oauth/authorize,
 * GET /mcp/oauth/callback.
 *
 * CONTRACTS (plan Turn-9 ratified keying table + preview):
 *  1. behavior-preserving — deterministic failure bodies byte-identical to the
 *     pre-migration golden; authorize/callback 302 redirect semantics preserved
 *     (volatile client_id inside consent/casdoor states normalized by decode).
 *  2. token account bucket — 5 wrong-secret form posts on ONE client_id → the
 *     6th is 429; a different client_id still reaches the handler (proves
 *     body.client_id keying works on the RFC6749 urlencoded shape — the
 *     SDK form-visibility fix d5148e6).
 *  3. register ip bucket — 51 invalid registrations from one socket → 51st 429
 *     (DCR flooding surface closed; ip_only declaration).
 *  4. authorize query keying — repeated failing authorize on one client_id →
 *     429 at the 6th (user_key = query.client_id ?? null).
 *  5. JSON tolerance on /token preserved byte-exact (ratified Turn 9 decision).
 *  6. DELETE success semantics — 204 with empty body preserved.
 *  7. no-shadowing statics — legacy router files deleted, mountMcp carries no
 *     oauth mounts, ROUTE_GATE_OPT_OUTS carries no oauth entries.
 *  8. wrong method on migrated paths → 405 METHOD_NOT_ALLOWED.
 *
 * CAPTURE_BASELINE=1 writes fixtures/oauth-migration-baseline.json from the
 * pre-migration stack. Redis cleanup uses the same prefix discipline as the
 * credentialed spec. The spec client is registered through the LIVE endpoint
 * and deleted through it (dogfooding) — never direct SQL.
 */

import "dotenv/config";
import { extJsonStringify, extJsonParse } from "@primebrick/sdk";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { acquireLiveStackLock, releaseLiveStackLock } from "./live-stack-lock.js";

const BASE_URL = "http://localhost:3001";
const CAPTURE = process.env.CAPTURE_BASELINE === "1";
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, "../../../..");
const FIXTURE_PATH = join(HERE, "fixtures", "oauth-migration-baseline.json");

const RUN = Date.now().toString(36);
const CLIENT_REDIRECT = "https://spec-client.example/cb";
const CLIENT_NAME = "OAuth Spec Client";
const UNKNOWN_CLIENT = "mcp_spec_nonexistent_client";

interface GoldenEntry {
  status: number;
  body: string;
  location?: string | null;
}
interface GoldenFixture {
  captured_at: string;
  endpoints: Record<string, GoldenEntry>;
}

let serverReachable = false;
let lockOwner: string | null = null;
let redisClient: { sendCommand: (args: string[]) => Promise<unknown> } | null = null;
let specClient: { client_id: string; client_secret: string } | null = null;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const b64urlJson = (o: unknown) => Buffer.from(extJsonStringify(o)).toString("base64url");
const SECURITY_AMENDED_PROBES = new Set([
  "authorize_consent_redirect",
  "authorize_casdoor_redirect",
  "callback_missing",
  "callback_bad_state",
  "callback_valid",
  "callback_error",
]);
const CALLBACK_STATE = b64urlJson({
  client_state: "cs",
  client_redirect_uri: "https://client.example/cb",
  mcp_client_id: "x",
});

type Probe = {
  key: string;
  method: string;
  path: string | ((c: { client_id: string; client_secret: string }) => string);
  form?: string | ((c: { client_id: string; client_secret: string }) => string);
  json?: unknown;
  needsClient?: boolean;
};

function probes(): Probe[] {
  return [
    { key: "token_no_grant_type", method: "POST", path: "/mcp/oauth/token", form: "client_id=x" },
    { key: "token_no_client_id", method: "POST", path: "/mcp/oauth/token", form: "grant_type=authorization_code" },
    { key: "token_unknown_client", method: "POST", path: "/mcp/oauth/token", form: `grant_type=authorization_code&client_id=${UNKNOWN_CLIENT}&code=x` },
    {
      key: "token_wrong_secret", method: "POST", path: "/mcp/oauth/token", needsClient: true,
      form: (c) => `grant_type=authorization_code&client_id=${c.client_id}&client_secret=wrong-secret&code=x`,
    },
    {
      key: "token_json_tolerance", method: "POST", path: "/mcp/oauth/token",
      json: { grant_type: "authorization_code", client_id: UNKNOWN_CLIENT, code: "x" },
    },
    {
      key: "token_unsupported_grant", method: "POST", path: "/mcp/oauth/token", needsClient: true,
      form: (c) => `grant_type=password&client_id=${c.client_id}&client_secret=${c.client_secret}`,
    },
    { key: "register_empty", method: "POST", path: "/mcp/oauth/register", json: {} },
    { key: "register_invalid_uri", method: "POST", path: "/mcp/oauth/register", json: { redirect_uris: ["not-a-url"] } },
    { key: "delete_unknown", method: "DELETE", path: `/mcp/oauth/register/${UNKNOWN_CLIENT}` },
    { key: "authorize_no_client_id", method: "GET", path: "/mcp/oauth/authorize" },
    { key: "authorize_bad_response_type", method: "GET", path: "/mcp/oauth/authorize?client_id=x&redirect_uri=https%3A%2F%2Fa.b%2Fcb&response_type=token" },
    { key: "authorize_unknown_client", method: "GET", path: `/mcp/oauth/authorize?response_type=code&client_id=${UNKNOWN_CLIENT}&redirect_uri=${encodeURIComponent("https://a.b/cb")}` },
    {
      key: "authorize_uri_mismatch", method: "GET", needsClient: true,
      path: (c) => `/mcp/oauth/authorize?response_type=code&client_id=${c.client_id}&redirect_uri=${encodeURIComponent("https://evil.example/cb")}`,
    },
    {
      key: "authorize_consent_redirect", method: "GET", needsClient: true,
      path: (c) => `/mcp/oauth/authorize?response_type=code&client_id=${c.client_id}&redirect_uri=${encodeURIComponent(CLIENT_REDIRECT)}&state=st1`,
    },
    {
      key: "authorize_casdoor_redirect", method: "GET", needsClient: true,
      path: (c) => `/mcp/oauth/authorize?response_type=code&client_id=${c.client_id}&redirect_uri=${encodeURIComponent(CLIENT_REDIRECT)}&state=st1&consent_approved=true`,
    },
    { key: "callback_missing", method: "GET", path: "/mcp/oauth/callback" },
    { key: "callback_bad_state", method: "GET", path: "/mcp/oauth/callback?code=x&state=aaaa" },
    { key: "callback_valid", method: "GET", path: `/mcp/oauth/callback?code=testcode&state=${CALLBACK_STATE}` },
    { key: "callback_error", method: "GET", path: `/mcp/oauth/callback?error=access_denied&state=${CALLBACK_STATE}` },
  ];
}

beforeAll(async () => {
  try {
    const res = await fetch(`${BASE_URL}/api/v1/health`, { signal: AbortSignal.timeout(3000) });
    serverReachable = res.status === 200 || res.status === 503;
  } catch {
    serverReachable = false;
  }
  if (!serverReachable) return;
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
  // Register the spec client through the LIVE endpoint — end-to-end preferred.
  // CAPTURE-MODE FALLBACK: pre-migration the register endpoint is broken
  // (auditable entity write without actor — user-ratified anomaly, fixed in
  // the migration itself), so the capture seeds the row via SQL. Post-migration
  // the endpoint works and the SQL branch never runs (dogfooding preserved).
  const res = await fetch(`${BASE_URL}/mcp/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: extJsonStringify({ redirect_uris: [CLIENT_REDIRECT], client_name: CLIENT_NAME }),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 201) {
    const body = extJsonParse(await res.text()) as { client_id: string; client_secret: string };
    specClient = { client_id: body.client_id, client_secret: body.client_secret };
  } else if (CAPTURE) {
    const { randomUUID } = await import("node:crypto");
    const clientId = `mcp_${randomUUID().replace(/-/g, "")}`;
    const clientSecret = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
    await pool.query(
      `INSERT INTO public.mcp_oauth_clients
         (client_id, client_secret, client_name, redirect_uris, grant_types, response_types, token_endpoint_auth_method, scope)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7, $8)`,
      [
        clientId, clientSecret, CLIENT_NAME, extJsonStringify([CLIENT_REDIRECT]),
        extJsonStringify(["authorization_code", "refresh_token"]), extJsonStringify(["code"]),
        "client_secret_post", "mcp:tools",
      ],
    );
    specClient = { client_id: clientId, client_secret: clientSecret };
  }
}, 120_000);

afterAll(async () => {
  if (serverReachable && specClient) {
    try {
      await fetch(`${BASE_URL}/mcp/oauth/register/${specClient.client_id}`, {
        method: "DELETE",
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      /* best effort */
    }
    // Belt-and-braces: pre-migration the DELETE may be broken too (same actor
    // class of defect) — SQL cleanup guarantees no spec rows linger in dev.
    await pool
      .query(`DELETE FROM public.mcp_oauth_clients WHERE client_id = $1`, [specClient.client_id])
      .catch(() => {});
  }
  await releaseLiveStackLock(redisClient, lockOwner);
  try {
    if (redisClient) {
      const { closeRedisClient } = await import("@primebrick/sdk");
      await closeRedisClient();
    }
  } catch {
    /* best effort */
  }
  await pool.end().catch(() => {});
});

async function runProbe(p: Probe): Promise<GoldenEntry> {
  const client = specClient ?? { client_id: "mcp_no_client", client_secret: "none" };
  const path = typeof p.path === "function" ? p.path(client) : p.path;
  const headers: Record<string, string> = {};
  let body: string | undefined;
  if (p.form !== undefined) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    body = typeof p.form === "function" ? p.form(client) : p.form;
  } else if (p.json !== undefined) {
    headers["content-type"] = "application/json";
    body = extJsonStringify(p.json);
  }
  const res = await fetch(`${BASE_URL}${path}`, {
    method: p.method,
    headers,
    body,
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });
  return { status: res.status, body: await res.text(), location: res.headers.get("location") };
}

async function cleanRateLimitKeys(): Promise<void> {
  if (!redisClient) return;
  const keys = (await redisClient.sendCommand(["KEYS", "primebrick:security_rate_limit:*"])) as string[];
  for (const k of keys) await redisClient.sendCommand(["DEL", String(k)]);
}

function loadFixture(): GoldenFixture {
  return extJsonParse(readFileSync(FIXTURE_PATH, "utf-8")) as GoldenFixture;
}

/**
 * Normalize volatile client identity out of redirect Locations.
 * consent redirect: client_id is a plaintext query param — regex normalization.
 * casdoor redirect: client_id hides inside the base64url state payload — the
 * state is decoded, the volatile field replaced, everything else compared
 * byte-exact (same normalization discipline as the S3 nonce precedent).
 */
function normalizeLocation(loc: string | null | undefined): string | null {
  if (!loc) return loc ?? null;
  let out = loc.replace(/mcp_[0-9a-f]{32}/g, "<client-id>");
  try {
    const u = new URL(out);
    const state = u.searchParams.get("state");
    if (state) {
      const decoded = extJsonParse(Buffer.from(state, "base64url").toString("utf-8")) as Record<string, unknown>;
      if (typeof decoded.mcp_client_id === "string") decoded.mcp_client_id = "<client-id>";
      u.searchParams.set("state", Buffer.from(extJsonStringify(decoded)).toString("base64url"));
      out = u.toString();
    }
  } catch {
    /* not a state-carrying location — regex normalization suffices */
  }
  return out;
}

// ─── CAPTURE MODE ────────────────────────────────────────────────────────────

describe.skipIf(!CAPTURE)("capture mode — golden baseline", () => {
  it("captures pre-migration responses", async () => {
    if (!serverReachable) throw new Error("capture requires the live pre-migration dev server on :3001");
    if (!specClient) throw new Error("capture requires the spec client registration to succeed (got no 201)");
    const endpoints: Record<string, GoldenEntry> = {};
    for (const p of probes()) {
      endpoints[p.key] = await runProbe(p);
    }
    mkdirSync(dirname(FIXTURE_PATH), { recursive: true });
    writeFileSync(FIXTURE_PATH, extJsonStringify({ captured_at: new Date().toISOString(), endpoints }, 2));
    console.log(`captured ${Object.keys(endpoints).length} probes → ${FIXTURE_PATH}`);
    expect(existsSync(FIXTURE_PATH)).toBe(true);
  }, 120_000);
});

// ─── Contract 1 — behavior-preserving golden comparison ─────────────────────

describe.skipIf(CAPTURE)("contract 1 — behavior-preserving golden comparison", () => {
  it("fixture exists", () => {
    expect(existsSync(FIXTURE_PATH)).toBe(true);
  });

  for (const p of probes()) {
    it(`${p.key} — status/body/location byte-identical to baseline`, async () => {
      if (!serverReachable || !specClient) return;
      const golden = loadFixture().endpoints[p.key];
      const live = await runProbe(p);

      // RATIFIED EXCEPTION (Turn 9b, user decision A): delete_unknown's golden
      // is a bug artifact — pre-migration EVERY delete 500'd on the missing
      // actor before reaching the not-found branch, so the legacy 404 was
      // unreachable dead code. Post-fix the intended branch is live: 404
      // invalid_client. Asserted explicitly instead of against the golden.
      if (p.key === "delete_unknown") {
        expect(live.status).toBe(404);
        expect(live.body).toBe('{"error":"invalid_client","error_description":"Client not found"}');
        return;
      }

      // Deliberate security amendment (TIC B/row 19): these probes pinned the
      // vulnerable pre-fix transaction model. They are asserted explicitly in
      // contract 9 instead of against the insecure golden bytes.
      if (SECURITY_AMENDED_PROBES.has(p.key)) return;

      expect(live.status).toBe(golden.status);
      // 3xx redirect bodies are NOT byte-compared: express's res.redirect body
      // varies with the caller's Accept header even pre-migration (text/plain
      // vs text/html variant) — it was never a stable contract. The redirect
      // contract is status + Location, both compared strictly. The factory
      // correctly writes an empty body.
      if (live.status < 300 || live.status >= 400) {
        expect(live.body).toBe(golden.body);
      }
      expect(normalizeLocation(live.location)).toBe(normalizeLocation(golden.location));
    });
  }
});

// ─── Contract 2 — token account bucket: client_secret brute force ────────────

describe.skipIf(CAPTURE)("contract 2 — token account bucket brute-force proof", () => {
  it("5 wrong-secret FORM posts on one client_id → 6th is 429; a different client_id reaches the handler", async () => {
    if (!serverReachable || !specClient) return;
    await cleanRateLimitKeys();
    const postToken = (clientId: string) =>
      fetch(`${BASE_URL}/mcp/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: `grant_type=authorization_code&client_id=${clientId}&client_secret=wrong-secret&code=x`,
        signal: AbortSignal.timeout(15_000),
      });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await postToken(specClient.client_id)).status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    const other = await postToken(`${UNKNOWN_CLIENT}_other`);
    expect(other.status).not.toBe(429);
    await cleanRateLimitKeys();
  }, 120_000);
});

// ─── Contract 3 — register ip bucket: DCR flooding ──────────────────────────

describe.skipIf(CAPTURE)("contract 3 — register ip-bucket flooding proof", () => {
  it("51 invalid registrations from one socket → 51st is 429", async () => {
    if (!serverReachable) return;
    await cleanRateLimitKeys();
    const statuses: number[] = [];
    for (let i = 0; i < 51; i++) {
      const res = await fetch(`${BASE_URL}/mcp/oauth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: extJsonStringify({}),
        signal: AbortSignal.timeout(15_000),
      });
      statuses.push(res.status);
    }
    expect(statuses.filter((s) => s === 400)).toHaveLength(50);
    expect(statuses[50]).toBe(429);
    await cleanRateLimitKeys();
  }, 180_000);
});

// ─── Contract 4 — authorize query keying ────────────────────────────────────

describe.skipIf(CAPTURE)("contract 4 — authorize client_id query keying", () => {
  it("failing authorize on one client_id → 429 at the 6th; a different client_id passes", async () => {
    if (!serverReachable) return;
    await cleanRateLimitKeys();
    const keyed = `mcp_keyed_${RUN}`;
    const mk = (clientId: string) =>
      fetch(`${BASE_URL}/mcp/oauth/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent("https://a.b/cb")}`, {
        redirect: "manual",
        signal: AbortSignal.timeout(15_000),
      });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await mk(keyed)).status);
    expect(statuses.slice(0, 5).every((s) => s === 400)).toBe(true);
    expect(statuses[5]).toBe(429);
    const other = await mk(`mcp_other_${RUN}`);
    expect(other.status).not.toBe(429);
    await cleanRateLimitKeys();
  }, 120_000);
});

// ─── Contract 6 — DELETE success semantics ──────────────────────────────────

describe.skipIf(CAPTURE)("contract 6 — DELETE success semantics preserved", () => {
  it("register then delete a throwaway client → 204 with empty body", async () => {
    if (!serverReachable) return;
    await cleanRateLimitKeys();
    const reg = await fetch(`${BASE_URL}/mcp/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: extJsonStringify({ redirect_uris: [CLIENT_REDIRECT], client_name: `${CLIENT_NAME} Throwaway` }),
      signal: AbortSignal.timeout(15_000),
    });
    expect(reg.status).toBe(201);
    const created = extJsonParse(await reg.text()) as { client_id: string };
    const del = await fetch(`${BASE_URL}/mcp/oauth/register/${created.client_id}`, {
      method: "DELETE",
      signal: AbortSignal.timeout(15_000),
    });
    expect(del.status).toBe(204);
    expect(await del.text()).toBe("");
    await cleanRateLimitKeys();
  }, 60_000);
});

// ─── Contract 7 — no-shadowing statics ──────────────────────────────────────

describe.skipIf(CAPTURE)("contract 7 — no-shadowing static assertions", () => {
  const read = (rel: string) => readFileSync(join(REPO_ROOT, rel), "utf-8");

  it("legacy oauth router files are deleted", () => {
    expect(existsSync(join(REPO_ROOT, "src/controllers/http/mcp/oauth-token.router.ts"))).toBe(false);
    expect(existsSync(join(REPO_ROOT, "src/controllers/http/mcp/oauth-dcr.router.ts"))).toBe(false);
    expect(existsSync(join(REPO_ROOT, "src/controllers/http/mcp/oauth-authorize.router.ts"))).toBe(false);
  });

  it("mountMcp no longer mounts any oauth router", () => {
    const src = read("src/controllers/http/mcp/index.ts");
    expect(src.includes("tokenRouter")).toBe(false);
    expect(src.includes("dcrRouter")).toBe(false);
    expect(src.includes("authorizeRouter")).toBe(false);
    expect(src.includes('app.use("/mcp/oauth"')).toBe(false);
  });

  it("ROUTE_GATE_OPT_OUTS carries no oauth entries — the census shrank", () => {
    const src = read("src/index.ts");
    expect(src.includes('match: "/mcp/oauth/register*"')).toBe(false);
    expect(src.includes('match: "/mcp/oauth/authorize"')).toBe(false);
    expect(src.includes('match: "/mcp/oauth/callback"')).toBe(false);
    expect(src.includes('match: "/mcp/oauth/token"')).toBe(false);
  });
});

// ─── Contract 9 — deliberate transactional-security amendments ─────────────

describe.skipIf(CAPTURE)("contract 9 — transactional-security amendments", () => {
  const validChallenge = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ"; // 43 chars, RFC7636 alphabet

  it("fresh authorize always enters server-side consent, even with consent_approved=true", async () => {
    if (!serverReachable || !specClient) return;
    for (const extra of ["", "&consent_approved=true"]) {
      const res = await fetch(
        `${BASE_URL}/mcp/oauth/authorize?response_type=code&client_id=${specClient.client_id}&redirect_uri=${encodeURIComponent(CLIENT_REDIRECT)}&state=st1&code_challenge=${validChallenge}&code_challenge_method=S256${extra}`,
        { redirect: "manual", signal: AbortSignal.timeout(15_000) },
      );
      expect([302, 303]).toContain(res.status);
      const location = res.headers.get("location") ?? "";
      expect(location).toContain("/mcp/consent");
      expect(location).not.toContain("/login/oauth/authorize");
      const url = new URL(location);
      expect(url.searchParams.get("transaction_id")).toBeTruthy();
      expect(url.searchParams.get("redirect_uri")).toBeNull();
      expect(url.searchParams.get("code_challenge")).toBeNull();
    }
  });

  it("foreign or malformed callback state is rejected without redirecting", async () => {
    if (!serverReachable) return;
    for (const key of ["callback_missing", "callback_bad_state", "callback_valid", "callback_error"]) {
      const probe = probes().find((p) => p.key === key)!;
      const live = await runProbe(probe);
      expect(live.status).toBeGreaterThanOrEqual(400);
      expect(live.status).toBeLessThan(500);
      expect(live.location).toBeNull();
      expect(live.body).toContain('"error":"invalid_request"');
    }
  });
});

// ─── Contract 8 — edge semantics ────────────────────────────────────────────

describe.skipIf(CAPTURE)("contract 8 — edge semantics", () => {
  it("wrong method on migrated paths → 405 METHOD_NOT_ALLOWED", async () => {
    if (!serverReachable) return;
    const res = await fetch(`${BASE_URL}/mcp/oauth/token`, { method: "GET", signal: AbortSignal.timeout(10_000) });
    expect(res.status).toBe(405);
    const problem = extJsonParse<Record<string, unknown>>(await res.text());
    expect(problem.internal_code).toBe("METHOD_NOT_ALLOWED");
  });
});
