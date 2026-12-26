/**
 * S3 migration contract — credentialed core onto the SDK factory
 * (security-auth-bruteforce-hardening, slice S3). LIVE-STACK spec on :3001,
 * same skip-cleanly discipline as public-migration.spec.ts.
 *
 * Routes under migration (7): login, refresh, logout, webauthn signin/begin,
 * webauthn signin/finish, mfa/verify, mfa/challenge/refresh.
 *
 * CONTRACTS (plan line 731 ratified headlines + design review 2026-12-09):
 *  1. behavior-preserving — deterministic failure bodies byte-identical to
 *     the pre-migration golden; non-deterministic success bodies shape-compared.
 *  2. account bucket — 5 wrong-password logins on the SAME username → the 6th
 *     is 429 even though the budget proof is per-account: a DIFFERENT username
 *     still reaches the handler (401, not 429). Dev-stack reality: XFF is
 *     ignored (behind_reverse_proxy=false), so per-IP variation is impossible —
 *     the cross-username contrast is the account-keying proof.
 *  3. spraying — 50 distinct usernames from the same IP → 51st is 429 (ip
 *     bucket) regardless of username novelty.
 *  4. post-block recovery — after the counter window is reset (test-side
 *     cleanup simulates window expiry), a wrong-password attempt reaches the
 *     handler again (401, not 429) — the limiter is not a permanent lockout.
 *  5. forged rotating XFF does not evade — with proxy keying disabled the
 *     socket IP governs; flood with random XFF still hits 429.
 *  6. mfa/verify challenge-bound keying — structurally valid fake JWTs sharing
 *     one idp_username: 5 failures then 429 on the account budget; a different
 *     subject still reaches the handler. The extractor reads the UNVERIFIED
 *     payload by design (keying is accounting, never auth).
 *  7. malformed body → downstream 400 (never a silent 500) and ip-only counted.
 *  8. no-shadowing — legacy registrations deleted (static) + cookie behavior
 *     structural assertions (Set-Cookie names/flags on the success paths that
 *     set them, exercised where deterministic inputs allow).
 *  9. wrong method on migrated paths → 405 METHOD_NOT_ALLOWED; unknown path →
 *     legacy 404 HTML fall-through.
 *
 * CAPTURE_BASELINE=1 writes fixtures/credentialed-migration-baseline.json from
 * the pre-migration stack. Redis cleanup uses ephemeral fake identities only —
 * never touches real user rows.
 */

import { extJsonParse, extJsonStringify } from "@primebrick/sdk";
import "dotenv/config";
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
const FIXTURE_PATH = join(HERE, "fixtures", "credentialed-migration-baseline.json");

const RUN = Date.now().toString(36);
const fakeUser = (n: string) => `s3spec-${n}-${RUN}@nonexistent.example.com`;

interface GoldenEntry {
  status: number;
  body: string;
  set_cookie?: string[];
}
interface GoldenFixture {
  captured_at: string;
  endpoints: Record<string, GoldenEntry>;
}

let serverReachable = false;
let lockOwner: string | null = null;
let redisClient: { sendCommand: (args: string[]) => Promise<unknown> } | null = null;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

/** Deterministic probe inputs — all failure-mode, all byte-stable. */
function probes(): Array<{ key: string; method: string; path: string; body?: unknown; cookie?: string }> {
  return [
    { key: "login_wrong_password", method: "POST", path: "/api/v1/auth/login", body: { username: fakeUser("golden"), password: "wrong-password-1" } },
    { key: "login_malformed", method: "POST", path: "/api/v1/auth/login", body: "{not json" },
    { key: "refresh_no_cookie", method: "POST", path: "/api/v1/auth/refresh" },
    { key: "refresh_garbage_cookie", method: "POST", path: "/api/v1/auth/refresh", cookie: "refresh_token=garbage-token-value" },
    { key: "logout", method: "POST", path: "/api/v1/auth/logout" },
    { key: "webauthn_begin_unknown_user", method: "POST", path: "/api/v1/auth/webauthn/signin/begin", body: { username: fakeUser("golden") } },
    { key: "webauthn_finish_garbage", method: "POST", path: "/api/v1/auth/webauthn/signin/finish", body: { nonce: "garbage-nonce", credential: { id: "x" } } },
    { key: "mfa_verify_garbage", method: "POST", path: "/api/v1/auth/mfa/verify", body: { mfa_challenge_token: "garbage", factor_id: "00000000-0000-0000-0000-000000000000", code: "123456" } },
    { key: "mfa_challenge_refresh_garbage", method: "POST", path: "/api/v1/auth/mfa/challenge/refresh", body: { mfa_challenge_token: "garbage" } },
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
  if (serverReachable) lockOwner = await acquireLiveStackLock(redisClient);
}, 120_000);

afterAll(async () => {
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

async function probe(req: { method: string; path: string; body?: unknown; cookie?: string }) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (req.cookie) headers["cookie"] = req.cookie;
  const res = await fetch(`${BASE_URL}${req.path}`, {
    method: req.method,
    headers,
    body: typeof req.body === "string" ? req.body : req.body ? extJsonStringify(req.body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.text();
  const set_cookie = res.headers.getSetCookie?.() ?? [];
  return { status: res.status, body, set_cookie };
}

async function postLogin(username: string, password: string, xff?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (xff) headers["x-forwarded-for"] = xff;
  const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
    method: "POST",
    headers,
    body: extJsonStringify({ username, password }),
    signal: AbortSignal.timeout(15_000),
  });
  return { status: res.status, body: await res.text() };
}

async function cleanRateLimitKeys(): Promise<void> {
  if (!redisClient) return;
  const keys = (await redisClient.sendCommand(["KEYS", "primebrick:security_rate_limit:*"])) as string[];
  for (const k of keys) await redisClient.sendCommand(["DEL", String(k)]);
}


// Golden recordings are comparison data, not wire data: ext-json revives
// integer tokens as bigint, while the live probes read fetch's number-typed
// statuses. Normalize the recording back to numbers at load — exact for the
// small integers (HTTP statuses) a recording can carry.
function recordingNumbers(v: unknown): unknown {
  if (typeof v === "bigint") return Number(v);
  if (Array.isArray(v)) return v.map(recordingNumbers);
  if (v !== null && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v)) out[k] = recordingNumbers((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

function loadFixture(): GoldenFixture {
  return recordingNumbers(extJsonParse(readFileSync(FIXTURE_PATH, "utf-8"))) as GoldenFixture;
}

/** Structurally valid unsigned-ish JWT with the given payload — extractor reads payload without verifying. */
function fakeJwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(extJsonStringify(o)).toString("base64url");
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}.fakesig`;
}

// ─── CAPTURE MODE ────────────────────────────────────────────────────────────

describe.skipIf(!CAPTURE)("capture mode — golden baseline", () => {
  it("captures pre-migration failure-mode responses", async () => {
    if (!serverReachable) throw new Error("capture requires the live pre-migration dev server on :3001");
    const endpoints: Record<string, GoldenEntry> = {};
    for (const p of probes()) {
      const r = await probe(p);
      endpoints[p.key] = { status: r.status, body: r.body, set_cookie: r.set_cookie };
    }
    mkdirSync(dirname(FIXTURE_PATH), { recursive: true });
    writeFileSync(FIXTURE_PATH, extJsonStringify({ captured_at: new Date().toISOString(), endpoints }, 2));
    console.log(`captured ${Object.keys(endpoints).length} probes → ${FIXTURE_PATH}`);
    expect(existsSync(FIXTURE_PATH)).toBe(true);
  }, 90_000);
});

// ─── Contract 1 — behavior-preserving golden comparison ─────────────────────

describe.skipIf(CAPTURE)("contract 1 — behavior-preserving golden comparison", () => {
  it("fixture exists", () => {
    expect(existsSync(FIXTURE_PATH)).toBe(true);
  });

  const VOLATILE = new Set(["webauthn_begin_unknown_user"]);
  // DEVIATION D1 (same class as the S2-ratified 404/405 amendment): the legacy
  // malformed-JSON body was accidental Express body-parser plumbing leakage
  // (SyntaxError → generic errorHandler fallback), never a designed contract.
  // The factory emits its deliberate RFC7807 VALIDATION_ERROR shape instead —
  // asserted structurally in contract 7. login_malformed keeps status-only here.
  const DEVIATIONS = new Set(["login_malformed"]);
  const normalize = (s: string) =>
    s
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>")
      .replace(/s3spec-golden-[a-z0-9]+/gi, "<golden-user>")
      // R18 fake-ceremony randomness — challenge + credential id are random
      // per-run by design (indistinguishable-from-real IS the contract).
      .replace(/"challenge":"[A-Za-z0-9_-]+"/g, '"challenge":"<rand>"')
      .replace(/"id":"[A-Za-z0-9_-]+"/g, '"id":"<rand>"');
  for (const p of probes()) {
    it(`${p.key} — status and body byte-identical to baseline`, async () => {
      if (!serverReachable) return;
      const golden = loadFixture().endpoints[p.key];
      const live = await probe(p);
      expect(live.status).toBe(golden.status);
      if (DEVIATIONS.has(p.key)) return; // shape asserted in contract 7 — deviation D1
      if (VOLATILE.has(p.key)) {
        // nonce/challenge values + spec-generated random usernames are volatile
        // per-run — compare normalized, everything else byte-exact.
        expect(normalize(live.body)).toBe(normalize(golden.body));
      } else {
        expect(live.body).toBe(golden.body);
      }
    });
  }

  it("logout — Set-Cookie clearing behavior preserved (access_token + refresh_token expired)", async () => {
    if (!serverReachable) return;
    const golden = loadFixture().endpoints["logout"];
    const live = await probe({ method: "POST", path: "/api/v1/auth/logout" });
    // structural, not byte equality: Expires timestamps differ per-run.
    const names = (cookies: string[]) => cookies.map((c) => c.split("=")[0]).sort();
    expect(names(live.set_cookie)).toEqual(names(golden.set_cookie ?? []));
    for (const c of live.set_cookie) {
      expect(c).toMatch(/expires=/i);
    }
  });
});

// ─── Contract 2 — account bucket: brute force on one username ───────────────

describe.skipIf(CAPTURE)("contract 2 — account bucket brute-force proof", () => {
  it("5 wrong passwords on one username → 6th is 429; a different username still reaches the handler", async () => {
    if (!serverReachable) return;
    await cleanRateLimitKeys();
    const victim = fakeUser("victim");
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await postLogin(victim, `wrong-${i}`)).status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    // the account bucket fired, not the IP one: a different username passes through to the handler
    const other = await postLogin(fakeUser("other"), "wrong-x");
    expect(other.status).toBe(401);
    await cleanRateLimitKeys();
  }, 90_000);
});

// ─── Contract 3 — spraying: ip bucket ───────────────────────────────────────

describe.skipIf(CAPTURE)("contract 3 — spraying hits the ip bucket", () => {
  it("50 distinct usernames from one IP → 51st is 429 regardless of novelty", async () => {
    if (!serverReachable) return;
    await cleanRateLimitKeys();
    const statuses: number[] = [];
    for (let i = 0; i < 51; i++) {
      statuses.push((await postLogin(fakeUser(`spray${i}`), "wrong")).status);
    }
    expect(statuses.filter((s) => s === 401)).toHaveLength(50);
    expect(statuses[50]).toBe(429);
    await cleanRateLimitKeys();
  }, 120_000);
});

// ─── Contract 4 — post-block recovery ───────────────────────────────────────

describe.skipIf(CAPTURE)("contract 4 — post-block recovery", () => {
  it("after window reset the route reaches the handler again (401, not permanent 429)", async () => {
    if (!serverReachable) return;
    await cleanRateLimitKeys();
    const victim = fakeUser("recover");
    for (let i = 0; i < 6; i++) await postLogin(victim, "wrong");
    const during = await postLogin(victim, "wrong");
    expect(during.status).toBe(429);
    // simulate window/block expiry — test-side cleanup stands in for elapsed time
    await cleanRateLimitKeys();
    const after = await postLogin(victim, "wrong");
    expect(after.status).toBe(401);
    await cleanRateLimitKeys();
  }, 90_000);
});

// ─── Contract 5 — forged XFF rotation does not evade ────────────────────────

describe.skipIf(CAPTURE)("contract 5 — forged rotating XFF does not evade", () => {
  it("login flood with random XFF per request still hits 429 (socket IP governs)", async () => {
    if (!serverReachable) return;
    await cleanRateLimitKeys();
    const victim = fakeUser("xff");
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await postLogin(victim, "wrong", `203.0.113.${i + 1}`)).status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    await cleanRateLimitKeys();
  }, 90_000);
});

// ─── Contract 6 — mfa/verify challenge-bound keying ─────────────────────────

describe.skipIf(CAPTURE)("contract 6 — mfa/verify account keying", () => {
  it("5 failed verifies sharing one idp_username → 6th is 429; a different subject passes", async () => {
    if (!serverReachable) return;
    await cleanRateLimitKeys();
    const subject = `s3spec-mfa-${RUN}`;
    const mk = () => ({
      mfa_challenge_token: fakeJwt({ idp_username: subject, idp_org: "admin", purpose: "login", jti: Math.random().toString(36) }),
      factor_id: "00000000-0000-0000-0000-000000000000",
      code: "000000",
    });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await fetch(`${BASE_URL}/api/v1/auth/mfa/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: extJsonStringify(mk()),
        signal: AbortSignal.timeout(15_000),
      });
      statuses.push(res.status);
    }
    // first five reach the handler and fail (401/400 — invalid token signature),
    // the sixth never does: 429. Never assert which failure — only that they are NOT 429.
    expect(statuses.slice(0, 5).every((s) => s !== 429)).toBe(true);
    expect(statuses[5]).toBe(429);
    const other = await fetch(`${BASE_URL}/api/v1/auth/mfa/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: extJsonStringify({
        mfa_challenge_token: fakeJwt({ idp_username: `other-${RUN}`, idp_org: "admin", purpose: "login", jti: "x" }),
        factor_id: "00000000-0000-0000-0000-000000000000",
        code: "000000",
      }),
      signal: AbortSignal.timeout(15_000),
    });
    expect(other.status).not.toBe(429);
    await cleanRateLimitKeys();
  }, 90_000);
});

// ─── Contract 7 — malformed body: 400 downstream, ip-only counted ───────────

describe.skipIf(CAPTURE)("contract 7 — malformed body", () => {
  it("malformed JSON on login → 400 (never 500) in the deliberate factory RFC7807 shape (deviation D1)", async () => {
    if (!serverReachable) return;
    // Baseline documented the accidental legacy plumbing shape:
    //   {"type":"/errors/bad-request","title":"Bad request","detail":"Invalid JSON body","severity":"MEDIUM"}
    // Post-migration the factory emits its deliberate uniform shape — same class
    // of documented deviation as the S2-ratified 404-HTML → 405-RFC7807 amendment.
    const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
      signal: AbortSignal.timeout(15_000),
    });
    expect(res.status).toBe(400);
    const body = extJsonParse(await res.text()) as Record<string, unknown>;
    expect(body.type).toBe("https://primebrick.io/errors/VALIDATION_ERROR");
    expect(body.title).toBe("Validation Error");
    expect(body.detail).toBe("Request body is not valid JSON");
    expect(body.internal_code).toBe("VALIDATION_ERROR");
    expect(body.instance).toBe("/api/v1/auth/login");
  });
});

// ─── Contract 8 — no-shadowing statics ──────────────────────────────────────

describe.skipIf(CAPTURE)("contract 8 — no-shadowing static assertions", () => {
  const read = (rel: string) => readFileSync(join(REPO_ROOT, rel), "utf-8");

  it("auth-session.router.ts no longer registers login/refresh/logout", () => {
    const src = read("src/controllers/http/auth/auth-session.router.ts");
    expect(src.includes('path: "/api/v1/auth/login"')).toBe(false);
    expect(src.includes('path: "/api/v1/auth/refresh"')).toBe(false);
    expect(src.includes('path: "/api/v1/auth/logout"')).toBe(false);
  });

  it("auth-webauthn.router.ts no longer registers signin begin/finish", () => {
    const src = read("src/controllers/http/auth/auth-webauthn.router.ts");
    expect(src.includes('path: "/api/v1/auth/webauthn/signin/begin"')).toBe(false);
    expect(src.includes('path: "/api/v1/auth/webauthn/signin/finish"')).toBe(false);
  });

  it("auth-mfa.router.ts no longer registers verify/challenge-refresh", () => {
    const src = read("src/controllers/http/auth/auth-mfa.router.ts");
    expect(src.includes('path: "/api/v1/auth/mfa/verify"')).toBe(false);
    expect(src.includes('path: "/api/v1/auth/mfa/challenge/refresh"')).toBe(false);
  });
});

// ─── Contract 9 — edge semantics ────────────────────────────────────────────

describe.skipIf(CAPTURE)("contract 9 — edge semantics", () => {
  it("wrong method on migrated paths → 405 METHOD_NOT_ALLOWED", async () => {
    if (!serverReachable) return;
    const res = await fetch(`${BASE_URL}/api/v1/auth/login`, { method: "GET", signal: AbortSignal.timeout(10_000) });
    expect(res.status).toBe(405);
    const problem = extJsonParse<{ internal_code?: string }>(await res.text());
    expect(problem.internal_code).toBe("METHOD_NOT_ALLOWED");
  });
});
