/**
 * auth-credentialed factory routes — S3 credentialed core slice
 * (security-auth-bruteforce-hardening plan). THE brute-force surface:
 * login, refresh, logout, webauthn signin begin/finish, mfa verify +
 * challenge/refresh — the whole reason the campaign exists.
 *
 * Behavior preservation discipline (golden byte-comparison in
 * credentialed-migration.spec.ts):
 * - handlers call the SAME services with the SAME inputs the legacy routers used;
 * - body validation replicates validation.ts `validateBody` byte-exactly
 *   (severity HIGH, instance=path, extra.issues) — written directly, never thrown;
 * - cookies replicate Express res.cookie/res.clearCookie byte-format via
 *   src/http/cookie-serialize.ts;
 * - errors thrown here propagate through the adapter to the BE errorHandler.
 *
 * Keying table ratified in design review 2026-12-09 (see plan DOC RECEIPTS Turn 6):
 * - login + signin/begin: trim(username), lowercased ONLY when it contains '@'
 *   (matches Casdoor: isUsernameLowered=false → usernames case-sensitive,
 *   emails always lowercase-normalized);
 * - mfa verify + challenge/refresh: idp_username read from the UNVERIFIED JWT
 *   payload (keying is accounting, never auth);
 * - refresh/logout/signin-finish: explicit ip_only (informed choices — see plan).
 */

import { z } from "zod";
import { extJsonParse, parseCookieHeader, type RpcRoute, type TrafficKeyContext } from "@primebrick/sdk";
import {
  LoginBodySchema,
  WebauthnSigninBeginSchema,
  WebauthnSigninFinishSchema,
  MfaLoginVerifySchema,
  MfaChallengeRefreshSchema,
} from "../../../modules/auth/dto.js";
import { makeAuthSessionService, makeWebauthnService, makeMfaService, makeInvitationService } from "./wiring.js";
import { buildUserFromClaims } from "../../../modules/auth/services/auth-session.service.js";
import { WebauthnService } from "../../../modules/auth/services/webauthn.service.js";
import { MfaService } from "../../../modules/auth/services/mfa.service.js";
import { sendJson } from "../../../http/sdk-route-adapter.js";
import { appendSetCookie, authCookies, serializeClearCookie, ORY_COOKIE_NAMES } from "../../../http/cookie-serialize.js";
import { getOryConfig } from "../../../modules/auth/services/ory/ory-config.js";
import { UnauthorizedError } from "../../../http/api-errors.js";

const SECURE = process.env.NODE_ENV === "production";

// ─── keying extractors (ratified table) ─────────────────────────────────────

/** trim; lowercase only for email-shaped input — exact Casdoor coherence. */
function usernameKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim();
  if (!t) return null;
  return t.includes("@") ? t.toLowerCase() : t;
}

function loginUserKey(ctx: TrafficKeyContext): string | null {
  const body = ctx.body as { username?: unknown } | undefined;
  return usernameKey(body?.username);
}

/** idp_username from the UNVERIFIED JWT payload — accounting only, never auth. */
function mfaSubjectKey(ctx: TrafficKeyContext): string | null {
  const body = ctx.body as { mfa_challenge_token?: unknown } | undefined;
  const token = body?.mfa_challenge_token;
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = extJsonParse(Buffer.from(parts[1]!, "base64url").toString("utf-8")) as { idp_username?: unknown };
    return typeof payload.idp_username === "string" && payload.idp_username ? payload.idp_username : null;
  } catch {
    return null;
  }
}

// ─── validation replication (byte-exact validateBody shape) ─────────────────

function writeZodError(res: Parameters<typeof sendJson>[0], err: z.ZodError, instance: string): void {
  sendJson(res, {
    type: "/errors/validation-error",
    title: "Validation error",
    status: 400,
    detail: "Request validation failed",
    severity: "HIGH",
    internal_code: "VALIDATION_ERROR",
    instance,
    extra: {
      issues: err.issues.map((i) => ({
        path: i.path.join("."),
        code: i.code,
        message: i.message,
      })),
    },
  }, 400);
}

/** Returns parsed body or null after writing the 400 — caller returns early. */
function parseBody<T>(
  schema: z.ZodType<T>,
  body: unknown,
  res: Parameters<typeof sendJson>[0],
  instance: string,
): T | null {
  const r = schema.safeParse(body);
  if (!r.success) {
    writeZodError(res, r.error, instance);
    return null;
  }
  return r.data;
}

// ─── origin derivation — exact port of getBrowserOrigin ─────────────────────

function browserOrigin(req: { headers: Record<string, unknown> }): string {
  const headers = req.headers as Record<string, string | undefined>;
  if (headers.origin) return headers.origin;
  if (headers.referer) {
    try {
      const u = new URL(headers.referer);
      return `${u.protocol}//${u.host}`;
    } catch {
      // fall through
    }
  }
  return `http://${headers.host}`;
}

function requestCtx(req: { headers: Record<string, unknown>; socket?: { remoteAddress?: string } }): {
  ip_address: string | undefined;
  user_agent: string | undefined;
} {
  const headers = req.headers as Record<string, string | undefined>;
  return {
    ip_address: headers["x-forwarded-for"] ?? req.socket?.remoteAddress,
    user_agent: headers["user-agent"],
  };
}


// ─── S4 — welcome/otp + login-alert: keyed on body.token (ratified) ──────────

function invitationTokenKey(ctx: TrafficKeyContext): string | null {
  const body = ctx.body as { token?: unknown } | undefined;
  return typeof body?.token === "string" && body.token ? body.token : null;
}

// Anti-enumeration routes answer 200 with the outcome embedded in the body
// ({"verified":false}...) — status-based success reward would reset the account
// bucket on every FAILED brute-force attempt. success_reward:false is the whole
// point of the OTP kill-shot. welcome/complete is exempt: its failures are real
// non-2xx, so the default reward semantics stay correct there — but its schema
// shares the token keyed bucket family; the flag only matters where failure is 2xx.
const TOKEN_KEYED = { class: "auth-public", user_key: invitationTokenKey, success_reward: false } as const;

const VerifyTokenSchema = z.object({ token: z.string().min(1, "Token is required") });
const SendOtpSchema = z.object({ token: z.string().min(1, "Token is required") });
const VerifyOtpSchema = z.object({
  token: z.string().min(1, "Token is required"),
  otp_code: z.string().length(6, "OTP code must be 6 digits"),
});
const CompleteInvitationSchema = z.object({
  token: z.string().min(1, "Token is required"),
  otp_code: z.string().length(6, "OTP code must be 6 digits"),
  new_password: z.string().min(8, "Password must be at least 8 characters"),
});
const LoginAlertSchema = z.object({
  alert_type: z.string().min(1, "Alert type is required"),
  token: z.string().min(1, "Token is required"),
});

// ─── routes ──────────────────────────────────────────────────────────────────

const IP_ONLY = { class: "auth-public", ip_only: true } as const;

export const authCredentialedRoutes: RpcRoute[] = [
  {
    method: "POST",
    path: "/api/v1/auth/login",
    auth: "public",
    body: (raw) => raw,
    traffic: { class: "auth-public", user_key: loginUserKey },
    handler: async ({ req, res, body }) => {
      const parsed = parseBody(LoginBodySchema, body, res, "/api/v1/auth/login");
      if (!parsed) return;
      const service = makeAuthSessionService();
      const outcome = await service.login(parsed, requestCtx(req));
      if ("mfa_required" in outcome) {
        sendJson(res, {
          success: false,
          mfa_required: true,
          mfa_challenge_token: outcome.mfa_challenge_token,
          available_factors: outcome.available_factors,
        });
        return;
      }
      // Engine-aware serialization (E2.1): the ory chain mints the D1-ratified
      // pb_at/pb_rt pair and its response user comes from the local
      // user_profile; the casdoor path is byte-unchanged.
      const cookieNames = outcome.engine === "ory" ? ORY_COOKIE_NAMES : undefined;
      appendSetCookie(res, authCookies(outcome.tokens, SECURE, cookieNames));
      sendJson(res, {
        success: true,
        user: outcome.user_override ?? buildUserFromClaims(outcome.claims),
      });
    },
  },
  {
    method: "POST",
    path: "/api/v1/auth/refresh",
    auth: "public",
    body: (raw) => raw,
    traffic: { ...IP_ONLY },
    handler: async ({ req, res }) => {
      const cookies = parseCookieHeader(req.headers.cookie);
      const service = makeAuthSessionService();
      // E2.3 — dispatch by COOKIE, never by config: the cookie present is the
      // proof of the engine that minted the session. A pre-flip casdoor
      // session keeps refreshing on casdoor after the flip; an ory session
      // rotates on hydra. Migration-window correct by construction.
      const oryRefreshToken = cookies[ORY_COOKIE_NAMES.rt] as string;
      if (oryRefreshToken) {
        const oryCfg = await getOryConfig();
        try {
          if (!oryCfg) throw new UnauthorizedError("Invalid refresh token", { internal_code: "REFRESH_TOKEN_INVALID" });
          const result = await service.refreshOry(oryRefreshToken, oryCfg);
          appendSetCookie(res, authCookies(result.tokens, SECURE, ORY_COOKIE_NAMES));
          sendJson(res, { success: true, user: result.user_override ?? buildUserFromClaims(result.claims as Record<string, unknown>) });
        } catch (err) {
          // mirror legacy byte-parity: clear the refresh cookie on any failure
          appendSetCookie(res, [serializeClearCookie(ORY_COOKIE_NAMES.rt, "/api/v1/auth/refresh")]);
          throw err;
        }
        return;
      }
      const refreshToken = cookies.refresh_token as string;
      try {
        const { tokens, claims } = await service.refresh(refreshToken);
        appendSetCookie(res, authCookies(tokens, SECURE));
        sendJson(res, { success: true, user: buildUserFromClaims(claims) });
      } catch (err) {
        // clear invalid refresh token cookie on any auth failure — exact legacy behavior
        appendSetCookie(res, [serializeClearCookie("refresh_token", "/api/v1/auth/refresh")]);
        throw err;
      }
    },
  },
  {
    method: "POST",
    path: "/api/v1/auth/logout",
    auth: "public",
    body: (raw) => raw,
    traffic: { ...IP_ONLY },
    handler: async ({ req, res }) => {
      // E2.3 — server-side revocation BEFORE clearing: the measured symmetric
      // cascade (revoking the access token kills the whole grant, refresh
      // included) makes logout instant end-to-end with only the pb_at cookie
      // in hand — pb_rt is path-scoped to the refresh endpoint and never
      // reaches here, by design. Best-effort: the user must always be able
      // to leave; a hydra hiccup is logged loudly inside the service, never
      // blocks the cookie clearing.
      const cookies = parseCookieHeader(req.headers.cookie);
      const oryAccessToken = cookies[ORY_COOKIE_NAMES.at] as string;
      if (oryAccessToken) {
        const oryCfg = await getOryConfig();
        if (oryCfg) {
          await makeAuthSessionService().revokeOrySession(oryAccessToken, oryCfg).catch(() => {});
        }
      }
      // Both cookie pairs are cleared — the browser may carry either engine's
      // pair across the migration window, and clearing a cookie that was never
      // set is a no-op by construction.
      appendSetCookie(res, [
        serializeClearCookie("access_token", "/"),
        serializeClearCookie("refresh_token", "/api/v1/auth/refresh"),
        serializeClearCookie(ORY_COOKIE_NAMES.at, "/"),
        serializeClearCookie(ORY_COOKIE_NAMES.rt, "/api/v1/auth/refresh"),
      ]);
      sendJson(res, { success: true });
    },
  },
  {
    method: "POST",
    path: "/api/v1/auth/webauthn/signin/begin",
    auth: "public",
    body: (raw) => raw,
    traffic: { class: "auth-public", user_key: loginUserKey },
    handler: async ({ req, res, body }) => {
      const parsed = parseBody(WebauthnSigninBeginSchema, body, res, "/api/v1/auth/webauthn/signin/begin");
      if (!parsed) return;
      const result = await makeWebauthnService().signinBegin(parsed.username, browserOrigin(req), requestCtx(req));
      sendJson(res, result);
    },
  },
  {
    method: "POST",
    path: "/api/v1/auth/webauthn/signin/finish",
    auth: "public",
    body: (raw) => raw,
    traffic: { ...IP_ONLY },
    handler: async ({ req, res, body }) => {
      const parsed = parseBody(WebauthnSigninFinishSchema, body, res, "/api/v1/auth/webauthn/signin/finish");
      if (!parsed) return;
      const result = await makeWebauthnService().signinFinish(
        parsed.nonce,
        parsed.credential,
        browserOrigin(req),
        requestCtx(req),
      );
      // tokens ride the result for the transport layer — never serialized in the body.
      // E4-W3 — the minted set is hydra's: the ORY cookie names, same as the
      // password login chain.
      const { tokens, ...publicResult } = result;
      appendSetCookie(res, authCookies(tokens, SECURE, ORY_COOKIE_NAMES));
      sendJson(res, publicResult);
    },
  },
  {
    method: "POST",
    path: "/api/v1/auth/mfa/verify",
    auth: "public",
    body: (raw) => raw,
    traffic: { class: "auth-public", user_key: mfaSubjectKey },
    handler: async ({ req, res, body }) => {
      const parsed = parseBody(MfaLoginVerifySchema, body, res, "/api/v1/auth/mfa/verify");
      if (!parsed) return;
      // Engine dispatch (E2.2): the ory chain resumes the parked dance through
      // the session service — the response contract is identical either way.
      const oryCfg = await getOryConfig();
      if (oryCfg) {
        const result = await makeAuthSessionService().verifyOryLoginMfa(
          parsed.mfa_challenge_token,
          parsed.factor_id,
          parsed.code,
          oryCfg,
          requestCtx(req),
        );
        appendSetCookie(res, authCookies(result.tokens, SECURE, ORY_COOKIE_NAMES));
        sendJson(res, { success: true, user: result.user_override ?? buildUserFromClaims(result.claims as Record<string, unknown>) });
        return;
      }
      const result = await makeMfaService().verifyAtLogin(
        parsed.mfa_challenge_token,
        parsed.factor_id,
        parsed.code,
        requestCtx(req),
      );
      appendSetCookie(res, authCookies(result.tokens, SECURE));
      sendJson(res, { success: true, user: buildUserFromClaims(result.claims as Record<string, unknown>) });
    },
  },
  {
    method: "POST",
    path: "/api/v1/auth/mfa/challenge/refresh",
    auth: "public",
    body: (raw) => raw,
    traffic: { class: "auth-public", user_key: mfaSubjectKey },
    handler: async ({ res, body }) => {
      const parsed = parseBody(MfaChallengeRefreshSchema, body, res, "/api/v1/auth/mfa/challenge/refresh");
      if (!parsed) return;
      const result = await makeMfaService().refreshLoginChallenge(parsed.mfa_challenge_token);
      sendJson(res, { success: true, ...result });
    },
  },
  {
    method: "POST",
    path: "/api/v1/auth/welcome/verify",
    auth: "public",
    body: (raw) => raw,
    traffic: { ...TOKEN_KEYED },
    handler: async ({ req, res, body }) => {
      const parsed = parseBody(VerifyTokenSchema, body, res, "/api/v1/auth/welcome/verify");
      if (!parsed) return;
      sendJson(res, await makeInvitationService().verifyToken(parsed.token, requestCtx(req)));
    },
  },
  {
    method: "POST",
    path: "/api/v1/auth/welcome/send-otp",
    auth: "public",
    body: (raw) => raw,
    traffic: { ...TOKEN_KEYED },
    handler: async ({ req, res, body }) => {
      const parsed = parseBody(SendOtpSchema, body, res, "/api/v1/auth/welcome/send-otp");
      if (!parsed) return;
      sendJson(res, await makeInvitationService().sendOtp(parsed.token, requestCtx(req)));
    },
  },
  {
    method: "POST",
    path: "/api/v1/auth/welcome/verify-otp",
    auth: "public",
    body: (raw) => raw,
    traffic: { ...TOKEN_KEYED },
    handler: async ({ req, res, body }) => {
      const parsed = parseBody(VerifyOtpSchema, body, res, "/api/v1/auth/welcome/verify-otp");
      if (!parsed) return;
      sendJson(res, await makeInvitationService().verifyOtp(parsed.token, parsed.otp_code, requestCtx(req)));
    },
  },
  {
    method: "POST",
    path: "/api/v1/auth/welcome/complete",
    auth: "public",
    body: (raw) => raw,
    traffic: { ...TOKEN_KEYED },
    handler: async ({ req, res, body }) => {
      const parsed = parseBody(CompleteInvitationSchema, body, res, "/api/v1/auth/welcome/complete");
      if (!parsed) return;
      sendJson(res, await makeInvitationService().completeInvitation(parsed.token, parsed.otp_code, parsed.new_password, requestCtx(req)));
    },
  },
  {
    method: "POST",
    path: "/api/v1/auth/login-alert",
    auth: "public",
    body: (raw) => raw,
    traffic: { ...TOKEN_KEYED },
    handler: async ({ res, body }) => {
      const parsed = parseBody(LoginAlertSchema, body, res, "/api/v1/auth/login-alert");
      if (!parsed) return;
      await makeInvitationService().processLoginAlert(parsed.alert_type, parsed.token);
      sendJson(res, { success: true });
    },
  },
];
