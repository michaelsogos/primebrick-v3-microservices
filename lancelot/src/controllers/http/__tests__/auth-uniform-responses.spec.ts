/**
 * Row 18 — response-semantics uniforming (security-auth-bruteforce-hardening).
 *
 * Anti-enumeration contract for the public auth surface. The wire NEVER
 * distinguishes failure modes; the audit plane ALWAYS preserves the true
 * reason. Both halves of the contract are pinned here, end-user side and
 * operator side, on the live stack (real BE :3001, real Casdoor, real PG).
 *
 * End-user contracts:
 *  1. LOGIN uniformity — wrong-password vs nonexistent-user responses are
 *     BYTE-IDENTICAL (status + body): 401, one internal_code, constant detail.
 *  2. LOGIN locked uniformity — a locked account's response is byte-identical
 *     to a wrong-password response (no account_locked leak, no minutes).
 *  3. WELCOME uniformity — verify/send-otp/verify-otp/complete failures are
 *     byte-identical across token states (garbage/expired/revoked/completed)
 *     and OTP states (no-otp/mismatch): 422 RFC7807, ONE internal_code per
 *     endpoint, constant detail. Valid token contrast still succeeds.
 *  4. WEBAUTHN begin uniformity — unknown user and existing-no-passkey user
 *     both receive well-formed publicKey options (fake), structurally
 *     indistinguishable from a real passkey user's: 200 + options.publicKey
 *     with challenge/rpId/timeout/allowCredentials — never an embedded
 *     status:error with a verbatim Casdoor msg.
 *  5. R-OBS observability — every probed failure writes an auth_events row
 *     carrying the TRUE machine reason in failure_reason. Rows for two
 *     wire-identical failures carry DIFFERENT true reasons: the detail the
 *     attacker lost survives exactly where the operator needs it.
 *
 * Harness: live-stack discipline (skip-cleanly, flood lock, RUN-unique
 * fixtures, probe user minted + destroyed, rate-limit keys cleaned between
 * probe groups — never the dev bootstrap admin).
 */

import "dotenv/config";
import { extJsonStringify, extJsonParse } from "@primebrick/sdk";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomHex, sha256Hex } from "./web-crypto-testkit.js";
import { Pool } from "pg";
import { acquireLiveStackLock, releaseLiveStackLock } from "./live-stack-lock.js";

const BASE_URL = "http://localhost:3001";
const RUN = Date.now().toString(36);
const PROBE_USERNAME = `probe_r18_${RUN}`;
const PROBE_PASSWORD = `R18!${randomHex(12)}`;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

let serverReachable = false;
let lockOwner: string | null = null;
let redisClient: { sendCommand: (args: string[]) => Promise<unknown> } | null = null;
let idp: { endpoint: string; clientId: string; clientSecret: string; org: string } | null = null;
let probeUserCreated = false;

const sha256 = sha256Hex;

/**
 * uuidv7 generator for fixtures — the DAL entity guard rejects non-v7 uuids
 * on writes (production rows get theirs from the DB default). Layout:
 * 48 bits unix-ms | version 7 | 12 rand bits | variant 10 | 62 rand bits.
 */
function uuidv7(): string {
  const ts = Date.now().toString(16).padStart(12, "0").slice(-12);
  const r = randomHex(10); // 20 hex chars
  const variant = "89ab"[randomHex(1).charCodeAt(0) % 4]!;
  const hex32 = ts + "7" + r.slice(0, 3) + variant + r.slice(4, 19);
  return `${hex32.slice(0, 8)}-${hex32.slice(8, 12)}-${hex32.slice(12, 16)}-${hex32.slice(16, 20)}-${hex32.slice(20, 32)}`;
}

// ─── fixture invitations (RUN-unique, direct DB, destroyed in teardown) ─────

interface FixtureInvitation {
  label: string;
  token: string;
  uuid: string;
  user_profile_uuid: string;
}
const fixtures: FixtureInvitation[] = [];

function makeToken(label: string): string {
  return `r18spec-${label}-${RUN}-${randomHex(8)}`;
}

async function insertInvitation(opts: {
  label: string;
  status: string;
  expires_at: Date;
  withOtp?: { code: string; expired?: boolean; attempts?: number };
}): Promise<FixtureInvitation> {
  const token = makeToken(opts.label);
  const uuid = uuidv7();
  const user_profile_uuid = uuidv7();
  // sha256 is async web-crypto now — resolve before the params array, never fake-sync.
  const token_hash = await sha256(token);
  const otp_hash = opts.withOtp ? await sha256(opts.withOtp.code) : null;
  await pool.query(
    `INSERT INTO public.user_invitations
       (uuid, user_profile_uuid, token_hash, status, email, expires_at,
        otp_hash, otp_expires_at, otp_attempts,
        created_at, created_by, updated_at, updated_by, version)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, clock_timestamp(),'r18-spec',clock_timestamp(),'r18-spec',1)`,
    [
      uuid,
      user_profile_uuid,
      token_hash,
      opts.status,
      `${opts.label}-${RUN}@spec.local`,
      opts.expires_at,
      otp_hash,
      opts.withOtp
        ? new Date(Date.now() + (opts.withOtp.expired ? -1 : 1) * 5 * 60_000)
        : null,
      opts.withOtp?.attempts ?? 0,
    ],
  );
  const fx = { label: opts.label, token, uuid, user_profile_uuid };
  fixtures.push(fx);
  return fx;
}

async function destroyFixtures(): Promise<void> {
  for (const fx of fixtures) {
    await pool
      .query(`DELETE FROM public.user_invitations WHERE uuid = $1`, [fx.uuid])
      .catch(() => {});
  }
}

// ─── helpers ────────────────────────────────────────────────────────────────

async function post(path: string, body: unknown): Promise<{ status: number; body: string }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: extJsonStringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  return { status: res.status, body: await res.text() };
}

async function cleanRateLimitKeys(): Promise<void> {
  if (!redisClient) return;
  const keys = (await redisClient.sendCommand(["KEYS", "primebrick:security_rate_limit:*"])) as string[];
  for (const k of keys) await redisClient.sendCommand(["DEL", String(k)]);
}

async function casdoorApi(path: string, init?: RequestInit): Promise<Record<string, unknown> | null> {
  if (!idp) throw new Error("idp config not loaded");
  const url = new URL(`${idp.endpoint}/api${path}`);
  url.searchParams.set("clientId", idp.clientId);
  url.searchParams.set("clientSecret", idp.clientSecret);
  const res = await fetch(url.toString(), {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const text = await res.text();
  try {
    return extJsonParse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function mintProbeUser(): Promise<void> {
  if (!idp) throw new Error("idp config not loaded");
  await deleteProbeUser();
  const res = await casdoorApi("/add-user", {
    method: "POST",
    body: extJsonStringify({
      owner: idp.org,
      name: PROBE_USERNAME,
      displayName: "R18 Uniform Probe",
      email: `${PROBE_USERNAME}@spec.local`,
      password: PROBE_PASSWORD,
      type: "normal-user",
    }),
  });
  probeUserCreated = res?.status === "ok";
}

async function deleteProbeUser(): Promise<void> {
  if (!idp) return;
  await casdoorApi("/delete-user", {
    method: "POST",
    body: extJsonStringify({ owner: idp.org, name: PROBE_USERNAME }),
  }).catch(() => {});
  probeUserCreated = false;
}

async function authEventsFor(where: string, params: unknown[]): Promise<Array<Record<string, unknown>>> {
  const r = await pool.query(
    `SELECT event_type, success, attempted_username, failure_reason, user_profile_uuid, event_at
       FROM public.auth_events WHERE ${where} ORDER BY event_at ASC`,
    params,
  );
  return r.rows;
}

// ─── setup / teardown ───────────────────────────────────────────────────────

beforeAll(async () => {
  try {
    const res = await fetch(`${BASE_URL}/api/v1/health`, { signal: AbortSignal.timeout(3000) });
    serverReachable = res.status === 200 || res.status === 503;
  } catch {
    serverReachable = false;
  }
  if (!serverReachable) return;

  const r = await pool.query(
    `SELECT key, value FROM system.config_entries
      WHERE key IN ('idp_endpoint','idp_client_id','idp_client_secret','idp_organization','redis_url')`,
  );
  const map = Object.fromEntries(r.rows.map((x) => [x.key, x.value]));
  idp = {
    endpoint: String(map.idp_endpoint).replace(/\/$/, ""),
    clientId: String(map.idp_client_id),
    clientSecret: String(map.idp_client_secret),
    org: String(map.idp_organization),
  };
  try {
    const { createRedisClient } = await import("@primebrick/sdk");
    redisClient = (await createRedisClient(String(map.redis_url))) as never;
  } catch {
    redisClient = null;
  }
  lockOwner = await acquireLiveStackLock(redisClient);
  await mintProbeUser();

  // fixture invitations in every interesting state
  await insertInvitation({ label: "valid", status: "PENDING", expires_at: new Date(Date.now() + 86400_000) });
  await insertInvitation({ label: "expired", status: "PENDING", expires_at: new Date(Date.now() - 60_000) });
  await insertInvitation({ label: "revoked", status: "REVOKED", expires_at: new Date(Date.now() + 86400_000) });
  await insertInvitation({ label: "completed", status: "COMPLETED", expires_at: new Date(Date.now() + 86400_000) });
  await insertInvitation({
    label: "otpactive",
    status: "OTP_SENT",
    expires_at: new Date(Date.now() + 86400_000),
    withOtp: { code: "000000" },
  });
  await insertInvitation({
    label: "otpnone",
    status: "PENDING",
    expires_at: new Date(Date.now() + 86400_000),
  });
}, 120_000);

afterAll(async () => {
  await destroyFixtures();
  await deleteProbeUser();
  await cleanRateLimitKeys().catch(() => {});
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

const fx = (label: string): FixtureInvitation => {
  const f = fixtures.find((x) => x.label === label);
  if (!f) throw new Error(`fixture ${label} missing`);
  return f;
};

// ─── 1-3. login uniformity ──────────────────────────────────────────────────

describe("login uniformity (live)", () => {
  it("wrong-password vs nonexistent-user produce byte-identical 401 AUTH_FAILED", async () => {
    if (!serverReachable || !probeUserCreated) return;
    await cleanRateLimitKeys();
    const wrongPw = await post("/api/v1/auth/login", { username: PROBE_USERNAME, password: "definitely-wrong" });
    await cleanRateLimitKeys();
    const noUser = await post("/api/v1/auth/login", { username: `ghost_${RUN}`, password: "definitely-wrong" });

    expect(wrongPw.status).toBe(401);
    expect(noUser.status).toBe(401);
    expect(noUser.body).toBe(wrongPw.body);
    const parsed = extJsonParse<Record<string, unknown>>(wrongPw.body);
    expect(parsed.internal_code).toBe("AUTH_FAILED");
    expect(parsed.detail).not.toMatch(/user does not exist|password is incorrect|doesn't exist/i);
  });

  it("R-OBS — the two wire-identical failures keep DIFFERENT true reasons in auth_events", async () => {
    if (!serverReachable || !probeUserCreated) return;
    const wrongRows = await authEventsFor("attempted_username = $1 AND event_type = 'login_failed'", [PROBE_USERNAME]);
    const ghostRows = await authEventsFor("attempted_username = $1 AND event_type = 'login_failed'", [`ghost_${RUN}`]);
    expect(wrongRows.length).toBeGreaterThan(0);
    expect(ghostRows.length).toBeGreaterThan(0);
    const wrongReason = String(wrongRows[wrongRows.length - 1]!.failure_reason ?? "");
    const ghostReason = String(ghostRows[ghostRows.length - 1]!.failure_reason ?? "");
    expect(wrongReason.length).toBeGreaterThan(0);
    expect(ghostReason.length).toBeGreaterThan(0);
    // the detail the wire hides survives in the audit plane — and it is the TRUE one
    expect(wrongReason).not.toBe(ghostReason);
  });

  it("locked account response is byte-identical to wrong-password response", async () => {
    if (!serverReachable || !probeUserCreated) return;
    // hammer the disposable probe account until Casdoor locks it — observed
    // via the audit plane ("too many times" in failure_reason). Rate-limit
    // keys cleaned between attempts: the ladder is not what we measure here.
    let lockedObserved = false;
    let referenceBody = "";
    for (let i = 0; i < 15 && !lockedObserved; i++) {
      await cleanRateLimitKeys();
      const r = await post("/api/v1/auth/login", { username: PROBE_USERNAME, password: "definitely-wrong" });
      if (!referenceBody) referenceBody = r.body;
      const all = await authEventsFor("attempted_username = $1 AND event_type = 'login_failed'", [PROBE_USERNAME]);
      lockedObserved = all.some((x) => /too many times/i.test(String(x.failure_reason ?? "")));
    }
    if (!lockedObserved) {
      // Casdoor lockout not triggering in this environment — report honestly
      // instead of pinning a contract nobody verified.
      throw new Error("casdoor lockout never triggered within 15 attempts — investigate threshold");
    }
    await cleanRateLimitKeys();
    const lockedProbe = await post("/api/v1/auth/login", { username: PROBE_USERNAME, password: "definitely-wrong" });
    expect(lockedProbe.status).toBe(401);
    expect(lockedProbe.body).toBe(referenceBody);
    const parsed = extJsonParse<Record<string, unknown>>(lockedProbe.body);
    expect(parsed.internal_code).toBe("AUTH_FAILED");
    expect(parsed.detail ?? "").not.toMatch(/locked|wait|minutes/i);
  }, 120_000);
});

// ─── 4. welcome uniformity ──────────────────────────────────────────────────

describe("welcome uniformity (live)", () => {
  it("verify — garbage/expired/revoked/completed are byte-identical uniform 422", async () => {
    if (!serverReachable) return;
    const states = [
      { label: "garbage", token: `r18spec-garbage-${RUN}` },
      { label: "expired", token: fx("expired").token },
      { label: "revoked", token: fx("revoked").token },
      { label: "completed", token: fx("completed").token },
    ];
    const responses: Array<{ label: string; status: number; body: string }> = [];
    for (const s of states) {
      await cleanRateLimitKeys();
      const r = await post("/api/v1/auth/welcome/verify", { token: s.token });
      responses.push({ label: s.label, ...r });
    }
    const reference = responses[0]!;
    expect(reference.status).toBe(422);
    for (const r of responses) {
      expect(r.status).toBe(422);
      expect(r.body).toBe(reference.body);
    }
    const parsed = extJsonParse<Record<string, unknown>>(reference.body);
    expect(parsed.internal_code).toBe("WELCOME_VERIFICATION_FAILED");
    // contrast: the valid fixture still verifies — success path untouched
    await cleanRateLimitKeys();
    const valid = await post("/api/v1/auth/welcome/verify", { token: fx("valid").token });
    expect(valid.status).toBe(200);
    expect(extJsonParse<Record<string, unknown>>(valid.body).valid).toBe(true);
  });

  it("send-otp — failure modes are byte-identical uniform 422", async () => {
    if (!serverReachable) return;
    const states = [
      { token: `r18spec-garbage-${RUN}` },
      { token: fx("expired").token },
      { token: fx("revoked").token },
      { token: fx("completed").token },
    ];
    const responses: Array<{ status: number; body: string }> = [];
    for (const s of states) {
      await cleanRateLimitKeys();
      responses.push(await post("/api/v1/auth/welcome/send-otp", { token: s.token }));
    }
    const reference = responses[0]!;
    expect(reference.status).toBe(422);
    for (const r of responses) {
      expect(r.status).toBe(422);
      expect(r.body).toBe(reference.body);
    }
    expect(extJsonParse<Record<string, unknown>>(reference.body).internal_code).toBe("WELCOME_OTP_SEND_FAILED");
  });

  it("verify-otp — garbage/no-otp/wrong-code are byte-identical uniform 422", async () => {
    if (!serverReachable) return;
    const states = [
      { token: `r18spec-garbage-${RUN}`, label: "garbage" },
      { token: fx("otpnone").token, label: "no-otp-yet" },
      { token: fx("otpactive").token, label: "wrong-code" },
    ];
    const responses: Array<{ label: string; status: number; body: string }> = [];
    for (const s of states) {
      await cleanRateLimitKeys();
      const r = await post("/api/v1/auth/welcome/verify-otp", { token: s.token, otp_code: "123456" });
      responses.push({ label: s.label, ...r });
    }
    const reference = responses[0]!;
    expect(reference.status).toBe(422);
    for (const r of responses) {
      expect(r.status).toBe(422);
      expect(r.body).toBe(reference.body);
    }
    expect(extJsonParse<Record<string, unknown>>(reference.body).internal_code).toBe("WELCOME_OTP_VERIFICATION_FAILED");
  });

  it("complete — garbage/revoked/completed are byte-identical uniform failures (no INVITATION_* oracle codes)", async () => {
    if (!serverReachable) return;
    const states = [
      { token: `r18spec-garbage-${RUN}` },
      { token: fx("revoked").token },
      { token: fx("completed").token },
    ];
    const responses: Array<{ status: number; body: string }> = [];
    for (const s of states) {
      await cleanRateLimitKeys();
      responses.push(
        await post("/api/v1/auth/welcome/complete", {
          token: s.token,
          otp_code: "123456",
          new_password: "x".repeat(12),
        }),
      );
    }
    const reference = responses[0]!;
    expect(reference.status).toBe(422);
    for (const r of responses) {
      expect(r.status).toBe(422);
      expect(r.body).toBe(reference.body);
    }
    const parsed = extJsonParse<Record<string, unknown>>(reference.body);
    expect(parsed.internal_code).toBe("WELCOME_COMPLETION_FAILED");
    expect(parsed.internal_code).not.toMatch(/INVITATION_ALREADY_COMPLETED|INVITATION_REVOKED|INVITATION_EXPIRED|OTP_INVALID/);
  });

  it("R-OBS — wire-identical welcome failures keep their true distinct reasons in auth_events", async () => {
    if (!serverReachable) return;
    const expiredRows = await authEventsFor(
      "user_profile_uuid = $1 AND event_type = 'welcome_verify_failed'",
      [fx("expired").user_profile_uuid],
    );
    const revokedRows = await authEventsFor(
      "user_profile_uuid = $1 AND event_type = 'welcome_verify_failed'",
      [fx("revoked").user_profile_uuid],
    );
    expect(expiredRows.length).toBeGreaterThan(0);
    expect(revokedRows.length).toBeGreaterThan(0);
    const expiredReason = String(expiredRows[0]!.failure_reason ?? "");
    const revokedReason = String(revokedRows[0]!.failure_reason ?? "");
    expect(expiredReason).toMatch(/expired/i);
    expect(revokedReason).toMatch(/revoked/i);
    expect(expiredReason).not.toBe(revokedReason);

    // OTP failures are audited too — wrong-code and no-otp carry distinct truth
    const wrongCodeRows = await authEventsFor(
      "user_profile_uuid = $1 AND event_type = 'welcome_otp_verify_failed'",
      [fx("otpactive").user_profile_uuid],
    );
    const noOtpRows = await authEventsFor(
      "user_profile_uuid = $1 AND event_type = 'welcome_otp_verify_failed'",
      [fx("otpnone").user_profile_uuid],
    );
    expect(wrongCodeRows.length).toBeGreaterThan(0);
    expect(noOtpRows.length).toBeGreaterThan(0);
    expect(String(wrongCodeRows[0]!.failure_reason ?? "")).not.toBe(String(noOtpRows[0]!.failure_reason ?? ""));
    // secrets never leak into the audit plane: no raw token, no otp code
    for (const row of [...expiredRows, ...wrongCodeRows]) {
      expect(String(row.failure_reason ?? "")).not.toContain("123456");
      expect(String(row.failure_reason ?? "")).not.toContain("r18spec-");
    }
  });
});

// ─── 5. webauthn uniformity ─────────────────────────────────────────────────

describe("webauthn signin/begin uniformity (live)", () => {
  it("unknown user and existing-no-passkey user both receive well-formed fake publicKey options", async () => {
    if (!serverReachable) return;
    await cleanRateLimitKeys();
    const ghost = await post("/api/v1/auth/webauthn/signin/begin", {
      username: `ghost_${RUN}`,
      origin: "http://localhost:5173",
    });
    await cleanRateLimitKeys();
    const noPasskey = await post("/api/v1/auth/webauthn/signin/begin", {
      username: PROBE_USERNAME,
      origin: "http://localhost:5173",
    });

    for (const r of [ghost, noPasskey]) {
      expect(r.status).toBe(200);
      const parsed = extJsonParse<{
        options?: { publicKey: { challenge: string; timeout: number; rpId: string; allowCredentials: { type: string; id: string }[] } };
        nonce: string;
      }>(r.body);
      // never the verbatim Casdoor oracle
      expect(extJsonStringify(parsed)).not.toMatch(/doesn't exist|does not exist|Found no credentials/i);
      const pk = parsed.options?.publicKey;
      expect(pk).toBeDefined();
      if (!pk) throw new Error("publicKey missing in passkey options response");
      expect(typeof pk.challenge).toBe("string");
      expect(pk.challenge.length).toBeGreaterThanOrEqual(16);
      expect(typeof pk.timeout).toBe("bigint"); // ext-json truth: integers decode as bigint — still pins numeric-ness (never a string)
      expect(typeof pk.rpId).toBe("string");
      expect(Array.isArray(pk.allowCredentials)).toBe(true);
      expect(pk.allowCredentials.length).toBeGreaterThan(0);
      expect(pk.allowCredentials[0].type).toBe("public-key");
      expect(typeof pk.allowCredentials[0].id).toBe("string");
      expect(typeof parsed.nonce).toBe("string");
    }
  });
});
