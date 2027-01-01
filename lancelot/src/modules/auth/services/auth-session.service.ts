/**
 * AuthSessionService — business logic for authentication session flows.
 *
 * Owns:
 *   - Casdoor OAuth token exchange (login + refresh)
 *   - JWT payload decoding + claim extraction
 *   - "me" profile fetch + "me" profile update (self-service)
 *
 * Note: /auth/refresh is a pure OAuth token exchange — it does NOT sync the
 * user_profile from Casdoor. Profile freshness is handled by resolveInternalUuid
 * (auth middleware, every authed request), UserService.updateUser (admin sync),
 * and /auth/me (FE reload after refresh). See
 * ai-plans/bugfix-refresh-sync-requires-actor.md for the rationale.
 *
 * The service is request-context-free. It returns plain result objects; the
 * controller is responsible for setting cookies on `res` and shaping the JSON
 * response. Errors are thrown as `ApiError` subclasses.
 *
 * Cookie policy:
 *   The service returns the raw tokens (`access_token`, `refresh_token`,
 *   `expires_in`) in the result. The controller's `setAuthCookies` helper
 *   writes them as httpOnly cookies. This keeps `res` out of the service.
 */


import { getAuthConfig } from "../config.js";
import { UserService } from "./user.service.js";
import { CasdoorService } from "./casdoor.service.js";
import { isAuthMethodAvailable, isAuthMethodRequired, logger, requireActor, extJsonParse } from "@primebrick/sdk";
import { DAL_NOW } from "@primebrick/dal-pg";
import { getCachePort } from "../../../cache/cache-port-holder.js";
import { stashKratosSession } from "./ory/kratos-session-stash.js";
import { UserPreferencesService } from "./user-preferences.service.js";
import { emitUserLockedForLoginFailure } from "./user-locked-events.js";
import {
  ApiError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "../../../http/api-errors.js";
import type { LoginBody, ProfileUpdate } from "../dto.js";
import type { UserProfileDetailDto } from "./user.service.js";
import {
  getAuthEventsService,
  type AuthRequestContext,
} from "./auth-events.service.js";
import { getOryConfig, type OryConfig } from "./ory/ory-config.js";
import {
  oryPasswordLoginChain,
  oryTotpStepUpChain,
  oryRefreshGrant,
  oryRevokeToken,
  type OryPendingStepUp,
} from "./ory/ory-login.orchestrator.js";
import { randomUUID } from "node:crypto";
import { getVaultSecrets } from "@primebrick/sdk";
import { getConfigEntriesService } from "./config-entries.service.js";
import {
  signMfaChallengeToken,
  verifyMfaChallengeToken,
} from "../mfa-challenge-token.js";

// --- Result types ---------------------------------------------------------

export interface TokenSet {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

export interface LoginResult {
  tokens: TokenSet;
  /** The Casdoor organization used for the exchange (useful for sync). */
  orgName: string;
  /** Decoded JWT claims (used by the controller to build the user response). */
  claims: Record<string, unknown>;
  /**
   * Engine that minted the tokens — 'casdoor' when absent (legacy default).
   * The controller uses it to pick the cookie names (pb_at/pb_rt on ory,
   * D1-ratified rename) and the response source.
   */
  engine?: "casdoor" | "ory";
  /**
   * Ory-engine only: the response user object built from the LOCAL
   * user_profile (the platform master record) — never from token claims.
   * When present the controller serializes it verbatim instead of
   * buildUserFromClaims.
   */
  user_override?: {
    username: string;
    idp_code: string;
    display_name: string;
    email: string;
    organization: string;
    expires_at: number;
    roles: Array<{ name: string; display_name: string; owner: string }>;
  };
}

/**
 * Result of login() when MFA is required.
 * The FE must present the MFA challenge UI and call POST /api/v1/auth/mfa/verify
 * with the challenge token + a TOTP code. No cookies are set in this case.
 */
export interface LoginMfaRequiredResult {
  mfa_required: true;
  mfa_challenge_token: string;
  available_factors: Array<{ factor_id: string; factor_type: string; label: string | null }>;
}

export type LoginOutcome = LoginResult | LoginMfaRequiredResult;

export interface RefreshResult extends LoginResult {}

export interface MeProfileResponse {
  profile: UserProfileDetailDto;
  has_passkey?: boolean;
  auth_method_enforcer_dismissed?: boolean;
  has_mfa?: boolean;
  /** W3.5-C — the admin-reset reenrollment mandate: the user MUST re-enroll
   *  a TOTP factor regardless of org policy; dismiss is refused while up. */
  mfa_reenroll_required?: boolean;
}

// --- Ory step-up parking (E2.2) ---------------------------------------------
// The paused-chain state lives server-side keyed by the challenge token's jti,
// same cache-port paradigm as the casdoor token stash (in-memory fallback for
// the single-instance dev case). Consumed ONLY on successful completion — a
// wrong code never burns the user's challenge.

interface OryPendingEntry {
  pending: OryPendingStepUp;
  login_key: string;
  org: string;
  attempted_username: string;
  expires_at: number;
}

const ORY_PENDING_TTL_MS = 5 * 60 * 1000; // 5 minutes, aligned with the challenge ttl default
const ORY_PENDING_PREFIX = "mfa-ory-pending:";
const oryPendingMemory = new Map<string, OryPendingEntry>();

async function parkOryPending(jti: string, entry: Omit<OryPendingEntry, "expires_at">): Promise<void> {
  const cache = getCachePort();
  if (cache) {
    await cache.set(ORY_PENDING_PREFIX + jti, entry, ORY_PENDING_TTL_MS);
    return;
  }
  oryPendingMemory.set(jti, { ...entry, expires_at: Date.now() + ORY_PENDING_TTL_MS });
}

/** Load WITHOUT consuming — wrong attempts must leave the challenge alive. */
async function loadOryPending(jti: string): Promise<Omit<OryPendingEntry, "expires_at"> | null> {
  const cache = getCachePort();
  if (cache) {
    const entry = await cache.get<Omit<OryPendingEntry, "expires_at">>(ORY_PENDING_PREFIX + jti);
    return entry ?? null;
  }
  const entry = oryPendingMemory.get(jti);
  if (!entry) return null;
  if (Date.now() > entry.expires_at) return null;
  return entry;
}

async function dropOryPending(jti: string): Promise<void> {
  const cache = getCachePort();
  if (cache) {
    await cache.del(ORY_PENDING_PREFIX + jti);
    return;
  }
  oryPendingMemory.delete(jti);
}

// --- Service --------------------------------------------------------------

export class AuthSessionService {
  constructor(
    private users: UserService,
    private casdoor: CasdoorService,
  ) {}

  // --- Login ---------------------------------------------------------------

  async login(input: LoginBody, request_ctx?: AuthRequestContext): Promise<LoginOutcome> {
    // Engine selection (config_entries `auth_engine` — additive key, unknown
    // to pre-migration code: coexistence by construction). The ory chain is
    // the measured 7-leg server-side dance; the casdoor path below is
    // byte-untouched for the whole migration window.
    const oryCfg = await getOryConfig();
    if (oryCfg) {
      return this.loginOry(input, oryCfg, request_ctx);
    }

    const cfg = await getAuthConfig();
    const tokenUrl = `${cfg.idp_endpoint}/api/login/oauth/access_token`;
    const formData = new URLSearchParams();
    formData.append("grant_type", "password");
    formData.append("client_id", cfg.oidc.client_id!);
    formData.append("client_secret", cfg.oidc.client_secret!);
    formData.append("username", input.username);
    formData.append("password", input.password);
    formData.append("scope", "openid profile email");
    formData.append("organization", cfg.idp_organization!);

    const response = await fetch(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: formData,
    });

    if (!response.ok) {
      const errorText = await response.text();
      try {
        await emitUserLockedForLoginFailure({
          attempted_username: input.username,
          idp_org: cfg.idp_organization!,
          failure_reason: errorText,
        }, {
          find_user: (identity, org) => this.users.getByLoginIdentity(identity, org),
          find_ui_locale: async (userUuid) =>
            (await new UserPreferencesService().findByKey(userUuid, "ui_locale"))?.value,
          // Lockout duration facts at the IDP source: this Casdoor's frozen
          // message never carries the duration inline, but the grant
          // application reports it — `failedSigninFrozenTime` on
          // admin/primebrick-api (the OAuth-grant app, never the machine one —
          // casdoor-integration.md). Onset-gated: one read per freeze window.
          find_locked_minutes: async () => {
            const client = await this.casdoor.getClient();
            const app = await client?.getApplication("primebrick-api", "admin");
            const minutes = Number(app?.failedSigninFrozenTime ?? 0);
            return minutes > 0 ? minutes : undefined;
          },
          acquire_onset: async (key, ttlMs) => {
            const port = getCachePort();
            if (!port) {
              logger.warn("Redis cache unavailable — USER_LOCKED onset dedupe degraded", { tags: ["auth"] });
              return true;
            }
            return port.setIfAbsent(key, { purpose: "user_locked" }, ttlMs);
          },
        });
      } catch (error) {
        logger.warn(`USER_LOCKED emission failed best-effort: ${error}`, { tags: ["auth"] });
      }
      // Insert FAILED login auth event (best-effort, non-blocking).
      // No JWT → no resolvable user UUID → user_profile_uuid is null,
      // attempted_username captures the username that was tried.
      await getAuthEventsService().insertEvent({
        event_type: "login_failed",
        success: false,
        attempted_username: input.username,
        failure_reason: errorText.slice(0, 500),
        request_ctx,
      });
      throw this.casdoorAuthError(errorText, response.status, "/api/v1/auth/login");
    }

    const data = (extJsonParse(await response.text())) as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
    };
    const claims = this.decodeJwtPayload(data.access_token);

    // Email-verified guard — gated by config_entries flag.
    if (cfg.enable_email_verification_check && claims.emailVerified === false) {
      throw new UnauthorizedError("The user email isn't verified yet", {
        internal_code: "email_not_verified",
      });
    }
    const roles = this.extractRoles(claims);
    if (!roles || roles.length === 0) {
      throw new ApiError(
        "/errors/forbidden",
        "User doesn't have permission",
        403,
        "User doesn't have permission",
        { internal_code: "user_no_permission", severity: "HIGH" },
      );
    }

    // MFA branch: if MFA is enabled and the user has enrolled factors, mint a
    // challenge token and return mfa_required instead of setting cookies.
    // The Casdoor tokens are stashed server-side (keyed by jti) and released
    // only after the user verifies a TOTP code via POST /api/v1/auth/mfa/verify.
    if (isAuthMethodAvailable(cfg.mfa_policy)) {
      // The Casdoor JWT `sub` is the idp_code. Resolve it to the internal
      // user_profiles.uuid before checking MFA factors (same resolution the
      // auth middleware does via resolveInternalUuid).
      const idpCode = claims.sub as string;
      if (idpCode) {
        const { getUserService } = await import("./user.service.js");
        const userUuid = await getUserService().resolveInternalUuid({
          idp_code: idpCode,
          email: (claims.email as string) ?? null,
          display_name: (claims.displayName as string) ?? (claims.name as string) ?? null,
          idp_org: (claims.owner as string) || undefined,
          idp_username: (claims.name as string) || undefined,
        });

        const { MfaService } = await import("./mfa.service.js");
        const mfaService = new MfaService(this.casdoor);
        const hasMfa = await mfaService.hasMfa(userUuid);
        if (hasMfa) {
          const idpOrg = (claims.owner as string) || cfg.idp_organization || "";
          const idpUsername = (claims.name as string) || input.username || "";
          const challenge = await mfaService.mintLoginChallenge(
            userUuid,
            idpCode,
            idpOrg,
            idpUsername,
            {
              access_token: data.access_token,
              refresh_token: data.refresh_token,
              expires_in: Number(data.expires_in), // ext-json revives integers as bigint — OAuth small-int boundary
            },
          );
          return {
            mfa_required: true,
            mfa_challenge_token: challenge.mfa_challenge_token,
            available_factors: challenge.available_factors,
          };
        }
      }
    }

    // Resolve the user UUID for the SUCCESS login auth event.
    // The Casdoor JWT `sub` is the idp_code — resolve it to the internal
    // user_profiles.uuid (same resolution the auth middleware does).
    const idpCode = claims.sub as string;
    let userUuid: string | undefined;
    if (idpCode) {
      try {
        const { getUserService } = await import("./user.service.js");
        userUuid = await getUserService().resolveInternalUuid({
          idp_code: idpCode,
          email: (claims.email as string) ?? null,
          display_name: (claims.displayName as string) ?? (claims.name as string) ?? null,
          idp_org: (claims.owner as string) || undefined,
          idp_username: (claims.name as string) || undefined,
        });
      } catch {
        // resolveInternalUuid may throw if the user doesn't exist yet —
        // the auth middleware will JIT-provision on the next authed request.
        // For the auth event, we log with user_profile_uuid = null.
      }
    }

    // Insert SUCCESS login auth event (best-effort, non-blocking).
    await getAuthEventsService().insertEvent({
      event_type: "login",
      success: true,
      user_profile_uuid: userUuid,
      attempted_username: input.username,
      request_ctx,
    });

    return {
      tokens: {
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        expires_in: Number(data.expires_in), // ext-json revives integers as bigint — OAuth small-int boundary
      },
      orgName: cfg.idp_organization!,
      claims,
    };
  }

  // --- Ory-engine login (E2.1) ----------------------------------------------

  /**
   * The ory-chain login: server-side orchestrated hydra dance with kratos
   * credential verification (the measured 7-leg chain). The response user is
   * built from the LOCAL user_profile — the platform master record — never
   * from token claims; roles ride the profile's `roles` column, the linkage
   * home the migration populates.
   *
   * Security planes preserved byte-identically: uniform anti-enumeration
   * failure (the wire never distinguishes unknown-user from wrong-password),
   * the audit events (login / login_failed) with the raw reason in
   * failure_reason, and the roles-presence gate.
   */
  private async loginOry(
    input: LoginBody,
    oryCfg: OryConfig,
    request_ctx?: AuthRequestContext,
  ): Promise<LoginOutcome> {
    const cfg = await getAuthConfig();
    const org = cfg.idp_organization!;
    // Keying table ratified 2026-12-09: trim; lowercase ONLY when email-shaped.
    const keyed = input.username.trim();
    const loginKey = keyed.includes("@") ? keyed.toLowerCase() : keyed;
    const loginId = `${org}:${loginKey}`;

    // W3.5-B policy posture per method plane: an `off` plane does not exist in
    // this deployment — enrolled factors on it must not trigger the step-up
    // (spec: auth-policy-matrix leg 5 — off makes enrolled MFA inert at login).
    const outcome = await oryPasswordLoginChain(loginId, input.password, oryCfg, {
      mfa_enabled: isAuthMethodAvailable(cfg.mfa_policy),
      passkey_enabled: isAuthMethodAvailable(cfg.passkey_policy),
    });

    if (!outcome.ok) {
      if (outcome.reason === "stepup_mandated") {
        // E2.2 — the chain is paused, not failed: park the pending state and
        // emit the SAME challenge contract the browser already knows. The
        // dance completes when /api/v1/auth/mfa/verify arrives with the code.
        //
        // TOTP slice boundary, honest: identities whose ONLY second factor is
        // webauthn still hit the explicit 501 — passkey step-up is E5
        // territory (the webauthn browser-flow relay is a different machine).
        if (!outcome.pending.methods.includes("totp") && !outcome.pending.methods.includes("lookup_secret")) {
          throw new ApiError(
            "/errors/mfa-stepup-unavailable",
            "MFA step-up not yet implemented",
            501,
            "This account requires a second factor. The step-up flow is not yet available on this engine.",
            { instance: "/api/v1/auth/login", internal_code: "MFA_STEPUP_NOT_IMPLEMENTED", severity: "HIGH" },
          );
        }

        const jti = randomUUID();
        const secret = getVaultSecrets().require("mfa_challenge_signing_secret");
        const ttlRow = await getConfigEntriesService().findByKey("mfa_challenge_token_ttl_seconds");
        const ttlParsed = parseInt(ttlRow?.value ?? "", 10);
        const ttl = isNaN(ttlParsed) ? 300 : ttlParsed;

        await parkOryPending(jti, {
          pending: outcome.pending,
          login_key: loginKey,
          org,
          attempted_username: input.username,
        });

        // factor_id is the method name itself — opaque echo for the FE, the
        // kratos method IS the factor in the ory world (no per-credential uuid
        // exists in the step-up flow shape).
        const available_factors = outcome.pending.methods
          .filter((m) => m === "totp" || m === "lookup_secret")
          .map((m) => ({ factor_id: m, factor_type: m, label: null }));
        const mfa_challenge_token = await signMfaChallengeToken(
          {
            jti,
            sub: loginId,
            idp_code: loginId,
            idp_org: org,
            idp_username: loginKey,
            available_factor_ids: outcome.pending.methods.filter((m) => m === "totp" || m === "lookup_secret"),
            purpose: "login_challenge",
          },
          secret,
          ttl,
        );

        return {
          mfa_required: true,
          mfa_challenge_token,
          available_factors,
        };
      }
      const failureDetail = outcome.reason === "chain_error" ? (outcome.detail ?? "chain error") : "bad credentials";
      await getAuthEventsService().insertEvent({
        event_type: "login_failed",
        success: false,
        attempted_username: input.username,
        failure_reason: `ory:${failureDetail}`.slice(0, 500),
        request_ctx,
      });
      throw new ApiError(
        "/errors/authentication-failed",
        "Authentication failed",
        401,
        "Invalid credentials",
        { instance: "/api/v1/auth/login", internal_code: "AUTH_FAILED", severity: "HIGH" },
      );
    }

    return this.buildOryLoginSuccess(
      outcome.identity_id,
      loginKey,
      org,
      outcome.tokens,
      input.username,
      request_ctx,
      { session_token: outcome.kratos_session_token, expires_at: outcome.kratos_session_expires_at },
    );
  }

  /**
   * The shared success tail of the ory login — used by the continuous chain
   * (password-only) and by the step-up completion (E2.2). Resolves the
   * profile keyed by the kratos identity id (the token subject IS the
   * identity truth), applies the roles gate, writes the audit event, builds
   * the response user from the LOCAL user_profile master record.
   */
  async buildOryLoginSuccess(
    identityId: string,
    loginKey: string,
    org: string,
    tokens: TokenSet,
    attemptedUsername: string,
    request_ctx?: AuthRequestContext,
    kratosSession?: { session_token?: string; jar_state?: Array<[string, string]>; expires_at?: string },
  ) {
    let userUuid: string | undefined;
    try {
      const { getUserService } = await import("./user.service.js");
      userUuid = await getUserService().resolveInternalUuid({
        idp_code: identityId,
        email: null,
        display_name: null,
        idp_org: org,
        idp_username: loginKey,
      });
    } catch {
      // resolution failure degrades to a null-uuid audit event, exactly like
      // the casdoor path — the middleware JIT is the resolver of record.
    }

    // The response is built from the LOCAL user_profile — platform master record.
    const profile = userUuid ? await this.users.getByUuid(userUuid) : null;
    if (!profile) {
      throw new ApiError(
        "/errors/authentication-failed",
        "Authentication failed",
        401,
        "Invalid credentials",
        { instance: "/api/v1/auth/login", internal_code: "AUTH_FAILED", severity: "HIGH" },
      );
    }

    // roles gate FIRST — a user without roles gets 403 and NO success audit,
    // exactly like the casdoor path ordering.
    const result = this.oryUserResultFromProfile(profile, identityId, loginKey, org, tokens);

    // W3.5-A — step-up session custody: the kratos session material is
    // retained server-side keyed by the platform user uuid, so internal
    // step-up verification can elevate THIS session on the engine (fresh
    // proof every time, native recovery-code support). Never browser-bound,
    // never in the database — dies with the kratos session expiry it carries.
    if (userUuid && kratosSession && (kratosSession.session_token || kratosSession.jar_state)) {
      const expiresAtMs = kratosSession.expires_at ? Date.parse(kratosSession.expires_at) : undefined;
      await stashKratosSession(userUuid, {
        session_token: kratosSession.session_token,
        jar_state: kratosSession.jar_state,
        expires_at: expiresAtMs && !isNaN(expiresAtMs) ? expiresAtMs : undefined,
      });
    }

    await getAuthEventsService().insertEvent({
      event_type: "login",
      success: true,
      user_profile_uuid: userUuid,
      attempted_username: attemptedUsername,
      request_ctx,
    });

    return { ...result, resolved_user_uuid: userUuid };
  }

  /**
   * Pure construction of the ory session result from the local profile —
   * roles extraction + gate + user_override shape. Shared by login, step-up
   * completion and refresh (E2.3): the roles gate applies identically at
   * every token issuance point, never only at login.
   */
  private oryUserResultFromProfile(
    profile: UserProfileDetailDto,
    identityId: string,
    loginKey: string,
    org: string,
    tokens: TokenSet,
  ) {
    // Suspension gate — kratos-inactive already refuses the password at
    // verification, but token issuance must fail closed even when state
    // drift says otherwise (refresh chains never touch kratos at all).
    if (profile.suspended_at) {
      throw new ApiError(
        "/errors/forbidden",
        "User is suspended",
        403,
        "This user has been suspended",
        { internal_code: "user_suspended", severity: "HIGH" },
      );
    }

    // Roles ride the profile row — object shape {name, display_name, owner}
    // written by the migration (the column awaited exactly this use). The
    // entity declares string[] as a legacy guess; the jsonb truth is objects —
    // the cast is the boundary of that honest shape (ledgered).
    const profileRoles = (profile.roles ?? []) as unknown as Array<{ name: string; display_name: string; owner: string }>;
    const roles = profileRoles.map((role) => ({
      name: role.name,
      display_name: role.display_name,
      owner: role.owner,
    }));
    if (!roles || roles.length === 0) {
      throw new ApiError(
        "/errors/forbidden",
        "User doesn't have permission",
        403,
        "User doesn't have permission",
        { internal_code: "user_no_permission", severity: "HIGH" },
      );
    }

    // expires_at from the minted token's own exp — session metadata for the FE.
    const claims = this.decodeJwtPayload(tokens.access_token);
    const expiresAt = typeof claims.exp === "number" ? claims.exp * 1000 : Number(claims.exp) * 1000;

    return {
      tokens,
      orgName: org,
      claims,
      engine: "ory" as const,
      user_override: {
        username: profile.idp_username ?? loginKey,
        idp_code: identityId,
        display_name: profile.display_name ?? (profile.idp_username ?? loginKey),
        email: profile.email ?? "",
        organization: profile.idp_org ?? org,
        expires_at: expiresAt,
        roles,
      },
    };
  }

  /**
   * E2.3 — refresh on the ory chain. The grant runs against hydra with the
   * measured rotation semantics: the response carries a NEW refresh token
   * (the presented one dies, the predecessor access token dies). Pure token
   * exchange parity with the casdoor path: NO profile sync, NO audit event
   * (rationale bugfix-refresh-sync-requires-actor.md). Refusals are uniform
   * — invalid_grant never leaks WHY (reuse detection is hydra's silent
   * detonation, not our copy).
   */
  async refreshOry(refreshToken: string, oryCfg: OryConfig) {
    if (!refreshToken) {
      throw new UnauthorizedError("No refresh token provided", {
        internal_code: "REFRESH_TOKEN_MISSING",
      });
    }

    const outcome = await oryRefreshGrant(refreshToken, oryCfg);
    if (!outcome.ok) {
      if (outcome.reason === "invalid_grant") {
        throw new UnauthorizedError("Invalid refresh token", {
          internal_code: "REFRESH_TOKEN_INVALID",
        });
      }
      throw new ApiError(
        "/errors/internal-error",
        "Authentication service error",
        500,
        "An error occurred while contacting the authentication service",
        { internal_code: "AUTH_SERVICE_ERROR", severity: "HIGH" },
      );
    }

    // the subject of the fresh token IS the identity truth — the profile
    // lookup by idp_code needs no JIT (the user logged in to exist).
    const claims = this.decodeJwtPayload(outcome.tokens.access_token);
    const sub = typeof claims.sub === "string" ? claims.sub : "";
    const profile = sub ? await this.users.getByIdpCode(sub) : null;
    if (!profile) {
      throw new UnauthorizedError("Invalid refresh token", {
        internal_code: "REFRESH_TOKEN_INVALID",
      });
    }

    const cfg = await getAuthConfig();
    const org = cfg.idp_organization!;
    return this.oryUserResultFromProfile(
      profile,
      sub,
      profile.idp_username ?? sub,
      org,
      outcome.tokens,
    );
  }

  /**
   * E2.3 — server-side revocation for logout. Best-effort by contract: the
   * user must always be able to leave, so a hydra hiccup is logged loudly
   * and never blocks the cookie clearing. MEASURED symmetric cascade: the
   * access token alone kills the whole grant — the path-scoped refresh
   * cookie never needs to reach the logout endpoint.
   */
  async revokeOrySession(accessToken: string, oryCfg: OryConfig): Promise<void> {
    const revoked = await oryRevokeToken(accessToken, oryCfg);
    if (!revoked) {
      logger.warn("ory session revocation refused or unreachable — cookies still cleared, grant may live until expiry", {
        tags: ["auth", "ory"],
      });
    }
  }

  /**
   * E2.2 — complete the login MFA challenge on the ory chain. The browser
   * presents the TOTP code; the parked chain resumes: kratos upgrades the
   * SAME session to aal2, hydra is told "authenticated" with the truthful
   * final assurance, tokens are minted only now.
   *
   * Contract preserved byte-identically with the casdoor machinery: wrong
   * code → 401 without consuming the challenge (the user may retry);
   * replay/expired/missing parking → 401 expired-or-used; success consumes
   * the parked state (single-use).
   */
  async verifyOryLoginMfa(
    challengeToken: string,
    factorId: string,
    code: string,
    oryCfg: OryConfig,
    request_ctx?: AuthRequestContext,
  ) {
    const secret = getVaultSecrets().require("mfa_challenge_signing_secret");
    const payload = await verifyMfaChallengeToken(challengeToken, secret);

    if (payload.purpose !== "login_challenge") {
      throw new ApiError(
        "/errors/mfa-wrong-purpose",
        "Token is not a login challenge",
        403,
        "The MFA challenge token was not issued for login.",
        { internal_code: "MFA_WRONG_PURPOSE", severity: "MEDIUM" },
      );
    }

    if (!payload.available_factor_ids.includes(factorId)) {
      throw new ApiError(
        "/errors/mfa-factor-not-allowed",
        "Factor not allowed for this challenge",
        403,
        "The selected MFA factor is not allowed for this challenge.",
        { internal_code: "MFA_FACTOR_NOT_ALLOWED", severity: "MEDIUM" },
      );
    }

    const parked = await loadOryPending(payload.jti);
    if (!parked) {
      throw new UnauthorizedError("MFA challenge expired or already used", {
        internal_code: "MFA_CHALLENGE_EXPIRED",
      });
    }

    const outcome = await oryTotpStepUpChain(parked.pending, code, oryCfg);
    if (!outcome.ok) {
      if (outcome.reason === "bad_code") {
        // the challenge stays alive — users mistype, retries cost nothing
        throw new UnauthorizedError("Invalid TOTP code", {
          internal_code: "MFA_INVALID_CODE",
        });
      }
      throw new ApiError(
        "/errors/mfa-chain-error",
        "Authentication service error",
        500,
        `The step-up chain failed: ${outcome.detail ?? "unknown"}`,
        { internal_code: "MFA_CHAIN_ERROR", severity: "HIGH" },
      );
    }

    // success — consume the parked state (single-use), then the same success
    // tail as the continuous chain.
    await dropOryPending(payload.jti);
    return this.buildOryLoginSuccess(
      outcome.identity_id,
      parked.login_key,
      parked.org,
      outcome.tokens,
      parked.attempted_username,
      request_ctx,
      { session_token: outcome.kratos_session_token, expires_at: outcome.kratos_session_expires_at },
    );
  }

  // --- Refresh -------------------------------------------------------------

  async refresh(refreshToken: string): Promise<RefreshResult> {
    if (!refreshToken) {
      throw new UnauthorizedError("No refresh token provided", {
        internal_code: "REFRESH_TOKEN_MISSING",
      });
    }

    const cfg = await getAuthConfig();
    const tokenUrl = `${cfg.idp_endpoint}/api/login/oauth/access_token`;
    const formData = new URLSearchParams();
    formData.append("grant_type", "refresh_token");
    formData.append("client_id", cfg.oidc.client_id!);
    formData.append("client_secret", cfg.oidc.client_secret!);
    formData.append("refresh_token", refreshToken);
    formData.append("scope", "openid profile email");
    formData.append("organization", cfg.idp_organization!);

    let response: Response;
    try {
      response = await fetch(tokenUrl, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: formData,
      });
    } catch (e) {
      throw new ApiError(
        "/errors/internal-error",
        "Authentication service error",
        500,
        "An error occurred while contacting the authentication service",
        { internal_code: "AUTH_SERVICE_ERROR", severity: "HIGH" },
      );
    }

    if (!response.ok) {
      const errorText = await response.text();
      throw this.casdoorAuthError(errorText, response.status, "/api/v1/auth/refresh");
    }

    const data = (extJsonParse(await response.text())) as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
    };
    const claims = this.decodeJwtPayload(data.access_token);

    // NOTE: /auth/refresh is a pure OAuth token exchange. It must NOT sync the
    // user_profile from Casdoor — that would require a DB write on a PUBLIC
    // route (no authenticated actor → requireActor() throws) and would add an
    // extra Casdoor HTTP call per refresh. Profile freshness is handled by:
    //   - resolveInternalUuid() in the auth middleware (every authed request,
    //     keeps idp_org / idp_username / JIT provisioning fresh)
    //   - UserService.updateUser() (admin-driven explicit Casdoor→Primebrick
    //     sync, sets last_synced_at under an authenticated actor)
    //   - /auth/me (FE reloads the profile after refresh; pure READ)
    // See ai-plans/bugfix-refresh-sync-requires-actor.md for the full rationale.

    return {
      tokens: {
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        expires_in: Number(data.expires_in), // ext-json revives integers as bigint — OAuth small-int boundary
      },
      orgName: cfg.idp_organization!,
      claims,
    };
  }

  // --- Me (self-service profile) -------------------------------------------

  async getMe(userUuid: string): Promise<MeProfileResponse> {
    // R3 machine branch — the machine identity plane: the actor string
    // `machine:<uuid>` is the namespaced grammar ratified in the design.
    // Machines have no user_profiles row BY LAW (the ghost defect died at
    // composition) — the profile shape mirrors the registry truth: the
    // machine row IS the master record. Passkey/MFA/enforcer are people
    // concepts, honestly false here.
    if (userUuid.startsWith("machine:")) {
      const machineUuid = userUuid.slice("machine:".length);
      const { getMachineProfileService } = await import("./machine-profile.service.js");
      const machine = await getMachineProfileService().getMachineByUuid(machineUuid);
      if (!machine) {
        throw new NotFoundError("Machine not found in registry", {
          internal_code: "MACHINE_PROFILE_NOT_FOUND",
        });
      }
      return {
        profile: {
          uuid: machine.uuid,
          display_name: machine.name,
          machine: true,
          hydra_client_id: machine.hydra_client_id,
          is_system: machine.is_system === true,
        } as never,
        has_passkey: false,
        auth_method_enforcer_dismissed: true,
        has_mfa: false,
      };
    }

    const profile = await this.users.getByUuid(userUuid);
    if (!profile) {
      throw new NotFoundError("User profile not found in database", {
        internal_code: "USER_PROFILE_NOT_FOUND",
      });
    }

    // Include passkey info for the FE auth method enforcer dialog logic
    const sessionState = await this.users.getSessionStateByUuid(userUuid);
    const authMethodEnforcerDismissed = sessionState?.auth_method_enforcer_dismissed ?? false;

    let hasPasskey = false;
    if (sessionState) {
      const { WebauthnService } = await import("./webauthn.service.js");
      const count = await new WebauthnService(this.casdoor).countPasskeysByUserProfileUuid(userUuid);
      hasPasskey = count > 0;
    }

    // Include MFA info for the FE auth method enforcer dialog logic
    let hasMfa = false;
    if (sessionState && isAuthMethodAvailable(getAuthConfig().mfa_policy)) {
      const { MfaService } = await import("./mfa.service.js");
      const mfaCount = await new MfaService(this.casdoor).countEnabledFactorsByUserProfileUuid(userUuid);
      hasMfa = mfaCount > 0;
    }

    return {
      profile,
      has_passkey: hasPasskey,
      auth_method_enforcer_dismissed: authMethodEnforcerDismissed,
      has_mfa: hasMfa,
      mfa_reenroll_required: sessionState?.mfa_reenroll_required ?? false,
    };
  }

  /**
   * Dismiss the auth method enforcer dialog for the current user.
   * Sets `auth_method_enforcer_dismissed = true` on the user_profile.
   *
   * Refuses with 403 when the user lacks a method whose policy is `required`
   * (W3.5-B generalized enforcement): a mandatory method cannot be dismissed
   * away, even if the FE is bypassed. The check measures POSSESSION, never
   * the mere policy — a user who already owns the required method is free
   * to dismiss (the enforcer would never show for them anyway).
   */
  async dismissAuthMethodEnforcer(userUuid: string): Promise<{ success: true }> {
    const cfg = getAuthConfig();

    // W3.5-C — the admin-reset mandate outranks every policy: the user MUST
    // re-enroll, no dismissal exists while the flag is up. (A user who
    // re-enrolled carries no flag — the check never fires for them.)
    const reenrollState = await this.users.getSessionStateByUuid(userUuid);
    if (reenrollState?.mfa_reenroll_required) {
      throw new ApiError(
        "/errors/mfa-reenroll-required",
        "Two-factor re-enrollment is mandatory",
        403,
        "Your two-factor authentication was reset by an administrator. You must set up a new factor before continuing — this step cannot be skipped.",
        { internal_code: "MFA_REENROLL_REQUIRED", severity: "HIGH" },
      );
    }

    if (isAuthMethodRequired(cfg.passkey_policy)) {
      const { WebauthnService } = await import("./webauthn.service.js");
      const passkeyCount = await new WebauthnService(this.casdoor).countPasskeysByUserProfileUuid(userUuid);
      if (passkeyCount === 0) {
        throw new ApiError(
          "/errors/passkey-required",
          "Passkey enrollment is mandatory",
          403,
          "This server requires all users to enroll a passkey. The dismissal request was refused.",
          { internal_code: "PASSKEY_REQUIRED", severity: "HIGH" },
        );
      }
    }

    if (isAuthMethodRequired(cfg.mfa_policy)) {
      const { MfaService } = await import("./mfa.service.js");
      const mfaCount = await new MfaService(this.casdoor).countEnabledFactorsByUserProfileUuid(userUuid);
      if (mfaCount === 0) {
        throw new ApiError(
          "/errors/mfa-required",
          "Two-factor authentication is mandatory",
          403,
          "This server requires all users to set up two-factor authentication. The dismissal request was refused.",
          { internal_code: "MFA_REQUIRED", severity: "HIGH" },
        );
      }
    }

    const actor = requireActor();
    await this.users.updateProfileInternal(userUuid, { auth_method_enforcer_dismissed: true });
    return { success: true };
  }

  async updateMe(userUuid: string, input: ProfileUpdate): Promise<MeProfileResponse> {
    const { display_name, email, avatar_color, avatar_initials, auth_method_enforcer_dismissed } = input;

    if (avatar_color !== undefined && !avatar_initials) {
      throw new ValidationError("avatar_initials is required when updating avatar_color", {
        internal_code: "AVATAR_INITIALS_REQUIRED",
      });
    }

    const updateBody: Record<string, unknown> = {};
    if (display_name !== undefined) updateBody.display_name = display_name;
    if (email !== undefined) updateBody.email = email;
    if (avatar_color !== undefined) updateBody.avatar_color = avatar_color;
    if (avatar_initials !== undefined) updateBody.avatar_initials = avatar_initials;
    if (auth_method_enforcer_dismissed !== undefined) updateBody.auth_method_enforcer_dismissed = auth_method_enforcer_dismissed;

    if (Object.keys(updateBody).length === 0) {
      throw new ValidationError("No fields to update", { internal_code: "NO_FIELDS" });
    }

    const profile = await this.users.getByUuid(userUuid);
    if (!profile) {
      throw new NotFoundError("User profile not found in database", {
        internal_code: "USER_PROFILE_NOT_FOUND",
      });
    }

    // Sync to Casdoor first (non-best-effort: fail if sync fails).
    const cdClient = await this.casdoor.getClient();
    if (cdClient) {
      let svgDataUri: string | undefined;
      if (avatar_color && avatar_initials) {
        const { generateHexagonAvatarSvg } = await import("../avatar-svg-generator.js");
        svgDataUri = generateHexagonAvatarSvg(avatar_initials, avatar_color);
      }

      const syncSuccess = await cdClient.updateUser({
        id: profile.idp_code,
        owner: profile.idp_org || undefined,
        name: profile.idp_username || undefined,
        displayName: (display_name as string) || profile.display_name,
        email: (email as string) || profile.email,
        customFields: {
          app_avatar_color: (avatar_color as string) || profile.avatar_color,
          app_avatar_shape: "hexagon",
          app_avatar_letters: (avatar_initials as string) || profile.avatar_initials,
        },
        ...(svgDataUri && { avatar: svgDataUri }),
      } as any);

      if (!syncSuccess) {
        throw new ApiError(
          "/errors/internal-error",
          "Casdoor™ sync failed",
          502,
          "Failed to sync profile to Casdoor™",
          {
            instance: "/api/v1/auth/me",
            internal_code: "CASDOOR_SYNC_FAILED",
            severity: "HIGH",
            extra: {
              issues: {
                error_details: "Casdoor API returned non-success status",
                casdoor_user_id: profile.idp_code,
                attempted_fields: Object.keys(updateBody),
              },
            },
          },
        );
      }
    }

    updateBody.last_synced_at = DAL_NOW;
    await this.users.updateProfileInternal(userUuid, updateBody as any);

    const updated = await this.users.getByUuid(userUuid);
    if (!updated) {
      throw new ApiError(
        "/errors/internal-error",
        "Failed to retrieve updated profile",
        500,
        "Profile update succeeded but re-fetch failed",
        { internal_code: "PROFILE_REFETCH_FAILED", severity: "HIGH" },
      );
    }
    return { profile: updated };
  }

  // --- Internal helpers ----------------------------------------------------

  private decodeJwtPayload(token: string): Record<string, any> {
    const parts = token.split(".");
    const encodedPayload = parts[1];
    const rawPayload = Buffer.from(encodedPayload, "base64").toString("utf-8");
    return extJsonParse(rawPayload);
  }

  private extractRoles(claims: Record<string, any>): Array<{ name: string; display_name: string; owner: string }> {
    return (claims.roles || [])
      .filter((role: any) => role.isEnabled !== false)
      .map((role: any) => ({
        name: role.name,
        display_name: role.displayName,
        owner: role.owner,
      }));
  }

  /**
   * Build the uniform anti-enumeration `ApiError` for a failed Casdoor grant.
   *
   * R18 response-semantics uniforming: the wire NEVER carries the verbatim
   * Casdoor reason — user-not-exists vs wrong-password vs account-locked vs
   * the remaining-chances countdown were all distinguishable oracles (byte
   * proof in `auth-uniform-responses.spec.ts`). The true reason is preserved
   * in the audit plane instead: callers write the raw Casdoor error text to
   * `auth_events.failure_reason` BEFORE this error is constructed. The error
   * must stay byte-uniform across every failure mode — do not reintroduce
   * parsing branches that alter detail/internal_code (the lock detection for
   * the future USER_LOCKED event belongs to the event emission path, never
   * to the wire).
   */
  private casdoorAuthError(errorText: string, httpStatus: number, instance: string): ApiError {
    void errorText; // parsed upstream into the audit plane — never forwarded
    const mappedStatus = httpStatus === 400 ? 401 : httpStatus;
    return new ApiError(
      "/errors/authentication-failed",
      instance === "/api/v1/auth/refresh" ? "Token refresh failed" : "Authentication failed",
      mappedStatus,
      "Invalid credentials",
      { instance, internal_code: "AUTH_FAILED", severity: "HIGH" },
    );
  }
}

// --- Cookie helper (controller-side) --------------------------------------

/**
 * Writes the auth tokens as httpOnly cookies on the response. This is the ONLY
 * place in the auth flow that touches `res` for cookies — kept in a small,
 * explicit helper so services stay response-context-free.
 */
export function setAuthCookies(res: import("express").Response, tokens: TokenSet): void {
  res.clearCookie("access_token", { path: "/" });
  res.cookie("access_token", tokens.access_token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: tokens.expires_in * 1000,
    path: "/",
  });
  if (tokens.refresh_token) {
    res.cookie("refresh_token", tokens.refresh_token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 24 * 60 * 60 * 1000,
      path: "/api/v1/auth/refresh",
    });
  }
}

/** Clear the refresh-token cookie (used on refresh failure). */
export function clearRefreshCookie(res: import("express").Response): void {
  res.clearCookie("refresh_token", { path: "/api/v1/auth/refresh" });
}

/**
 * Build the public user object returned by login/refresh from decoded JWT
 * claims. Pure function — no I/O.
 */
export function buildUserFromClaims(claims: Record<string, any>): {
  username: string;
  idp_code: string;
  display_name: string;
  email: string;
  organization: string;
  expires_at: number;
  roles: Array<{ name: string; display_name: string; owner: string }>;
} {
  const roles = (claims.roles || [])
    .filter((role: any) => role.isEnabled !== false)
    .map((role: any) => ({
      name: role.name,
      display_name: role.displayName,
      owner: role.owner,
    }));
  return {
    username: claims.name || claims.username || claims.preferred_username,
    // The Casdoor JWT `sub` IS the user's idp_code — session metadata for
    // the FE account-switch guard; NOT identity (that is /auth/me's).
    idp_code: claims.sub,
    display_name: claims.displayName || claims.name || claims.username || claims.preferred_username,
    email: claims.email,
    organization: claims.organization,
    expires_at: Number(claims.exp) * 1000,
    roles,
  };
}
