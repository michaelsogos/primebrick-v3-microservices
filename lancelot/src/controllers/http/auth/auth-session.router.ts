/**
 * auth-session.router — thin controller for authentication session endpoints.
 *
 * Endpoints:
 *   POST   /api/v1/auth/login    → Casdoor OAuth password grant, sets cookies
 *   POST   /api/v1/auth/refresh  → Casdoor OAuth refresh grant, sets cookies
 *   GET    /api/v1/auth/config   → public auth flags (enable_webauthn, passkey_required, enable_mfa)
 *   PATCH  /api/v1/auth/me       → self-service profile update
 *   GET    /api/v1/auth/me       → fetch own profile
 *   GET    /api/v1/auth/me/meta  → metadata for the self-service profile form
 *
 * The router contains NO business logic. Cookies are set via the
 * `setAuthCookies` / `clearRefreshCookie` helpers (the only place the auth
 * flow touches `res` for cookies). All errors are thrown as `ApiError`
 * subclasses and converted to RFC 7807 by the centralized `errorHandler`.
 */

import type { RequestHandler, Response } from "express";
import { z } from "zod";

import { makeProtectedRouter } from "../../../http/protected-router.js";
import { registerRoutes } from "../../../http/define-route.js";
import { asyncHandler } from "../../../http/async-handler.js";
import { validateBody } from "../../../http/validation.js";
import { rbacHandler } from "../../../modules/auth/rbac.middleware.js";
import { Permission, getAuthConfig, isSnakeKey } from "@primebrick/sdk";
import {
  setAuthCookies,
  clearRefreshCookie,
  buildUserFromClaims,
} from "../../../modules/auth/services/auth-session.service.js";
import { makeAuthSessionService, makeUserPreferencesService, makeUserService } from "./wiring.js";
import { LoginBodySchema, ProfileUpdateSchema, makeChangeOwnPasswordSchema } from "../../../modules/auth/dto.js";
import { PasswordPolicy, DEFAULT_PASSWORD_POLICY } from "../../../modules/auth/password-policy.js";
import { UnauthorizedError, ApiError, ValidationError } from "../../../http/api-errors.js";
import type { EntityMeta } from "../../../http/entity-meta.types.js";
import { assembleMeta } from "../../../http/meta-assembler.js";
import { withColumnConstraints } from "@primebrick/dal-pg";
import { UserProfileEntity } from "../../../modules/auth/user_profile_entity.js";
import { etagMiddleware } from "../../../http/etag-middleware.js";
import type { CacheEntry } from "@primebrick/sdk";
import type { UserPreferencesMap } from "../../../modules/auth/services/user-preferences.service.js";
import {
  approveOauthTransaction,
  denyOauthTransaction,
} from "../../../modules/mcp/oauth/oauth-transaction.service.js";



// Schema for self-service password change — requires current_password + newPassword
const ChangeMyPasswordSchema = makeChangeOwnPasswordSchema(DEFAULT_PASSWORD_POLICY);

/**
 * Preference-write body — `{ value: <any json> }`. `z.unknown()` accepts
 * `undefined`, so the handler additionally requires the key to be present
 * (`null` is a legitimate preference value; absent `value` is a 400).
 */
const PreferenceSetSchema = z.object({ value: z.unknown() }).strict();

const McpOauthConsentSchema = z
  .object({
    transaction_id: z.string().min(32).max(128),
    decision: z.enum(["approve", "deny"]),
  })
  .strict();

/** Preference key — snake_case family name, bounded by the entity column. */
const PreferenceKeySchema = z
  .string()
  .min(1)
  .max(128)
  .refine(isSnakeKey, { message: "app.common.validation.snake_key" });

/** Metadata for the self-service profile form (`GET /api/v1/auth/me/meta`).
 *  Canonical `EntityMeta` shape — no `table` (form-only meta). */
const meMeta: EntityMeta = withColumnConstraints({
  entity: "user_profile",
  translation_key: "user_profile",
  uid: "uuid",
  display_field: "display_name",
  // Explicit because this meta is served directly, not via `assembleMeta`
  // (which would default `display_name` to `"${" + display_field + "}"`).
  display_name: "${display_name}",
  columns: [
    // R7.3 — the pinned-identity visibility contract (dal-pg construction
    // error, user directive 2026-12-27) forbids the never-visible pin the
    // derivation used to synthesize here: display_field named no served
    // column, so the pipeline materialized display_name invisible and then
    // pinned it. The /me form is hardcoded and already edits display_name
    // — serving the column is not a product-visible change, it only makes
    // the meta structurally correct (canonical pin shape, as the
    // user-profiles admin meta authors it).
    { key: "display_name", label_key: "system.entities.user_profile.fields.display_name", type: "text", order: -2, default_visible: true, sticky: true, hideable: false },
    { key: "idp_is_admin", label_key: "system.entities.user_profile.fields.is_admin", type: "boolean", order: 0, tooltip: "system.entities.user_profile.hints.is_admin", tooltip_priority: "WARNING", tooltip_title: "system.entities.user_profile.hints.is_admin_title", show_form_tooltip: true },
    { key: "idp_is_verified", label_key: "system.entities.user_profile.fields.is_verified", type: "boolean", order: 1, tooltip: "system.entities.user_profile.hints.is_verified", tooltip_priority: "HINT", tooltip_title: "system.entities.user_profile.hints.is_verified_title", show_form_tooltip: true },
    { key: "idp_email_verified", label_key: "system.entities.user_profile.fields.email_verified", type: "boolean", order: 2, tooltip: "system.entities.user_profile.hints.email_verified", tooltip_priority: "HINT", tooltip_title: "system.entities.user_profile.hints.email_verified_title", show_form_tooltip: true },
    { key: "auth_method_enforcer_dismissed", label_key: "system.entities.user_profile.fields.auth_method_enforcer_dismissed", type: "boolean", order: 3, tooltip: "system.entities.user_profile.hints.auth_method_enforcer_dismissed", tooltip_priority: "HINT", tooltip_title: "system.entities.user_profile.hints.auth_method_enforcer_dismissed_title", show_form_tooltip: true },
    { key: "last_synced_at", label_key: "system.entities.user_profile.fields.last_synced_at", type: "datetime", order: 7, default_visible: false, audited: true },
  ],
}, UserProfileEntity);

function requireUserId(req: { user?: { id?: string } }): string {
  const userId = (req as any).user?.id;
  if (!userId) {
    throw new UnauthorizedError("User ID not found in request", {
      internal_code: "USER_NOT_AUTHENTICATED",
    });
  }
  return userId;
}

export function authSessionRouter() {
  const router = makeProtectedRouter();
  const service = makeAuthSessionService();




  const updateMe: RequestHandler = asyncHandler(async (req, res) => {
    const userId = requireUserId(req);
    const { profile } = await service.updateMe(userId, req.body as z.infer<typeof ProfileUpdateSchema>);
    res.json({ success: true, profile });
  });

  const getMe: RequestHandler = asyncHandler(async (req, res) => {
    const userId = requireUserId(req);
    const { profile, has_passkey, auth_method_enforcer_dismissed, has_mfa } = await service.getMe(userId);
    // Expanded permission set — same data the RBAC middleware computes per
    // request (roles → role_mappings → wildcard patterns). The FE uses it for
    // per-CTA enablement; BE enforcement stays authoritative.
    const permissions = req.user ? Array.from(req.user.permissions) : [];
    // `is_admin` = Primebrick admin (role_mappings-derived) — NOT the Casdoor
    // console flag `profile.idp_is_admin` (mirror only, never an auth gate).
    res.json({ success: true, profile, is_admin: req.user?.isAdmin === true, has_passkey, auth_method_enforcer_dismissed, has_mfa, permissions });
  });

  const getMeMeta: RequestHandler = asyncHandler(async (_req, res) => {
    res.json(assembleMeta(meMeta, UserProfileEntity));
  });

  /**
   * POST /api/v1/auth/me/dismiss-auth-method-enforcer
   * Dismiss the auth method enforcer dialog (passkey/MFA prompt) for the current user.
   */
  const dismissAuthMethodEnforcer: RequestHandler = asyncHandler(async (req, res) => {
    const userId = requireUserId(req);
    const result = await service.dismissAuthMethodEnforcer(userId);
    res.json(result);
  });

  /**
   * POST /api/v1/auth/me/change-password
   * Self-service password change for the authenticated user.
   * Requires the current password for verification (sent to Casdoor).
   * The email notification is sent by UserService.changeOwnPassword().
   */
  const changeMyPassword: RequestHandler = asyncHandler(async (req, res) => {
    const userId = requireUserId(req);
    const { current_password, newPassword } = req.body as z.infer<typeof ChangeMyPasswordSchema>;
    const userService = makeUserService();
    const result = await userService.changeOwnPassword(userId, current_password, newPassword);
    if (result.status !== "ok") {
      throw new ApiError(
        "/errors/internal-error",
        "Password change failed",
        502,
        result.msg || "Casdoor™ returned an error while changing the password",
        { internal_code: "CASDOOR_CHANGE_PASSWORD_FAILED", severity: "HIGH" },
      );
    }

    res.json({ success: true });
  });

  /**
   * Public auth configuration — returns only the flags the FE needs to decide
   * which login methods to show. No secrets, no endpoint URLs.
   * `GET /api/v1/auth/config`
   */

  // ─── User preferences (self-service KV — AUTHENTICATED_USER) ────────────
  //
  //   GET    /api/v1/auth/me/preferences        → { preferences: {key: value} }
  //   PUT    /api/v1/auth/me/preferences/:key   → set {value}
  //   DELETE /api/v1/auth/me/preferences/:key   → remove
  //
  // The GET runs the consolidated cache chain: Redis (`@Cached` on the
  // entity) → ETag (`etagMiddleware` + `res.locals.cacheEntry` → 304 on
  // unchanged re-polls) → the FE sessionStorage mirror.
  const prefService = makeUserPreferencesService();

  const validatePreferenceKey: RequestHandler = (req, _res, next) => {
    const parsed = PreferenceKeySchema.safeParse(req.params.key);
    if (!parsed.success) {
      throw new ValidationError("Invalid preference key", {
        internal_code: "USER_PREFERENCE_KEY_INVALID",
      });
    }
    req.params.key = parsed.data;
    next();
  };

  const getPreferences: RequestHandler = asyncHandler(async (req, res, next) => {
    res.locals.cacheEntry = await prefService.getAll(requireUserId(req));
    next();
  });

  const sendPreferences: RequestHandler = asyncHandler(async (_req, res) => {
    res.json((res.locals.cacheEntry as CacheEntry<{ preferences: UserPreferencesMap }>).data);
  });

  const getPreference: RequestHandler = asyncHandler(async (req, res, next) => {
    res.locals.cacheEntry = await prefService.getOne(requireUserId(req), req.params.key as string);
    next();
  });

  const sendPreference: RequestHandler = asyncHandler(async (_req, res) => {
    res.json((res.locals.cacheEntry as CacheEntry<{ key: string; value: unknown }>).data);
  });

  const setPreference: RequestHandler = asyncHandler(async (req, res) => {
    const userId = requireUserId(req);
    const body = req.body as z.infer<typeof PreferenceSetSchema>;
    if (!("value" in body)) {
      throw new ValidationError("Missing 'value' in request body", {
        internal_code: "USER_PREFERENCE_VALUE_REQUIRED",
      });
    }
    await prefService.set(userId, req.params.key as string, body.value, userId);
    res.json({ success: true });
  });

  const deletePreference: RequestHandler = asyncHandler(async (req, res) => {
    const userId = requireUserId(req);
    await prefService.remove(userId, req.params.key as string, userId);
    res.json({ success: true });
  });

  const submitMcpOauthConsent: RequestHandler = asyncHandler(async (req, res) => {
    const userId = requireUserId(req);
    const body = req.body as z.infer<typeof McpOauthConsentSchema>;
    const identity = {
      user_uuid: userId,
      idp_code: req.user?.idp_code,
      idp_username: req.user?.idp_username ?? undefined,
    };

    try {
      if (body.decision === "approve") {
        const tx = await approveOauthTransaction(body.transaction_id, identity);
        if (!tx) {
          throw new ValidationError("Invalid, expired, or already-used OAuth transaction", {
            internal_code: "MCP_OAUTH_TRANSACTION_INVALID",
          });
        }
        res.json({ success: true, decision: "approved", transaction_id: tx.transaction_id });
        return;
      }

      const tx = await denyOauthTransaction(body.transaction_id);
      if (!tx) {
        throw new ValidationError("Invalid, expired, or already-used OAuth transaction", {
          internal_code: "MCP_OAUTH_TRANSACTION_INVALID",
        });
      }
      const redirectParams = new URLSearchParams({
        error: "access_denied",
        error_description: "The user denied the authorization request",
        ...(tx.client_state ? { state: tx.client_state } : {}),
      });
      res.json({
        success: true,
        decision: "denied",
        redirect_uri: `${tx.client_redirect_uri}?${redirectParams.toString()}`,
      });
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(
        "/errors/mcp-oauth-consent-unavailable",
        "OAuth consent unavailable",
        503,
        err instanceof Error ? err.message : "OAuth transaction store unavailable",
        { internal_code: "MCP_OAUTH_TRANSACTION_STORE_UNAVAILABLE" },
      );
    }
  });

  registerRoutes(router, [
    {
      method: "post",
      path: "/api/v1/auth/mcp-oauth-consent",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      middlewares: [validateBody(McpOauthConsentSchema)],
      handler: submitMcpOauthConsent,
    },
    {
      method: "patch",
      path: "/api/v1/auth/me",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      middlewares: [validateBody(ProfileUpdateSchema)],
      handler: updateMe,
    },
    {
      method: "get",
      path: "/api/v1/auth/me",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      handler: getMe,
    },
    {
      method: "get",
      path: "/api/v1/auth/me/meta",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      handler: getMeMeta,
    },
    {
      method: "post",
      path: "/api/v1/auth/me/dismiss-auth-method-enforcer",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      handler: dismissAuthMethodEnforcer,
    },
    {
      method: "post",
      path: "/api/v1/auth/me/change-password",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      middlewares: [validateBody(ChangeMyPasswordSchema)],
      handler: changeMyPassword,
    },
    {
      method: "get",
      path: "/api/v1/auth/me/preferences",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      middlewares: [getPreferences, etagMiddleware()],
      handler: sendPreferences,
    },
    {
      method: "get",
      path: "/api/v1/auth/me/preferences/:key",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      middlewares: [validatePreferenceKey, getPreference, etagMiddleware()],
      handler: sendPreference,
    },
    {
      method: "put",
      path: "/api/v1/auth/me/preferences/:key",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      middlewares: [validatePreferenceKey, validateBody(PreferenceSetSchema)],
      handler: setPreference,
    },
    {
      method: "delete",
      path: "/api/v1/auth/me/preferences/:key",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      middlewares: [validatePreferenceKey],
      handler: deletePreference,
    },
  ]);

  return router;
}
