/**
 * auth-webauthn.router — thin controller for WebAuthn / passkey endpoints.
 *
 * Endpoints:
 *   POST   /api/v1/auth/webauthn/signin/begin    → start passkey signin (PUBLIC)
 *   POST   /api/v1/auth/webauthn/signin/finish   → complete passkey signin, sets cookies (PUBLIC)
 *   POST   /api/v1/auth/webauthn/signup/begin    → start passkey enrollment (AUTHENTICATED_USER)
 *   POST   /api/v1/auth/webauthn/signup/finish   → complete passkey enrollment (AUTHENTICATED_USER)
 *   GET    /api/v1/auth/webauthn/credentials     → list enrolled passkeys (AUTHENTICATED_USER)
 *   DELETE /api/v1/auth/webauthn/credentials/:id → remove a passkey (AUTHENTICATED_USER)
 *
 * The router contains NO business logic. Cookies are set via the
 * `setAuthCookies` helper (inside the service, on the signin finish path).
 * All errors are thrown as `ApiError` subclasses and converted to RFC 7807
 * by the centralized `errorHandler`.
 *
 * Origin forwarding:
 *   The browser's `Origin` header is forwarded to Casdoor so it computes the
 *   correct WebAuthn `rpId`. Without this, the rpId would be the BE's outbound
 *   host and `navigator.credentials.get()` would fail in the browser.
 */

import type { RequestHandler, Response } from "express";
import { z } from "zod";

import { makeProtectedRouter } from "../../../http/protected-router.js";
import { registerRoutes } from "../../../http/define-route.js";
import { asyncHandler } from "../../../http/async-handler.js";
import { validateBody } from "../../../http/validation.js";
import { rbacHandler } from "../../../modules/auth/rbac.middleware.js";
import { Permission } from "@primebrick/sdk";
import { makeWebauthnService } from "./wiring.js";
import {
  WebauthnSigninBeginSchema,
  WebauthnSigninFinishSchema,
  WebauthnSignupFinishSchema,
} from "../../../modules/auth/dto.js";
import { UnauthorizedError } from "../../../http/api-errors.js";

/** Require an authenticated user and return their UUID (user_profiles.uuid). */
function requireUserUuid(req: import("express").Request): string {
  const userId = (req as any).user?.id;
  if (!userId) {
    throw new UnauthorizedError("User ID not found in request", {
      internal_code: "USER_NOT_AUTHENTICATED",
    });
  }
  return userId;
}

const CredentialIdParamSchema = z.object({
  id: z.string().min(1),
});

/**
 * E4-W3 — passkey management re-verifies the current password: the kratos
 * settings flow is session-bound and lancelot never retains kratos sessions
 * (a retained one would survive the consent revocation by construction).
 */
const CurrentPasswordBodySchema = z.object({
  current_password: z.string().min(1),
});

export function authWebauthnRouter() {
  const router = makeProtectedRouter();
  const service = makeWebauthnService();



  const signupBegin: RequestHandler = asyncHandler(async (req, res) => {
    const userUuid = requireUserUuid(req);
    const body = CurrentPasswordBodySchema.parse(req.body ?? {});
    const result = await service.signupBegin(userUuid, body.current_password);
    res.json(result);
  });

  const signupFinish: RequestHandler = asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof WebauthnSignupFinishSchema>;
    // Capture the browser's User-Agent and the authenticator attachment for
    // rich passkey display in the profile page. The FE already sends
    // `authenticatorAttachment` inside the encoded credential object
    // (see codec.ts:encodeAuthenticatorAttestation).
    const userAgent = req.get("user-agent");
    const cred = body.credential as { authenticatorAttachment?: string } | undefined;
    const authenticatorAttachment = cred?.authenticatorAttachment;
    // Optional User-Agent Client Hints platformVersion (Chrome/Edge only)
    // lets us distinguish Windows 10 from Windows 11.
    const platformVersion = body.platform_version;
    const result = await service.signupFinish(
      body.nonce,
      body.credential,
      userAgent,
      authenticatorAttachment,
      platformVersion,
    );
    res.json(result);
  });

  const listCredentials: RequestHandler = asyncHandler(async (req, res) => {
    const userUuid = requireUserUuid(req);
    const credentials = await service.listCredentials(userUuid);
    res.json({ success: true, credentials });
  });

  const deleteCredential: RequestHandler = asyncHandler(async (req, res) => {
    const params = CredentialIdParamSchema.parse(req.params);
    const body = CurrentPasswordBodySchema.parse(req.body ?? {});
    const userUuid = requireUserUuid(req);
    const result = await service.deleteCredential(
      params.id,
      userUuid,
      body.current_password,
    );
    res.json(result);
  });

  registerRoutes(router, [
    {
      method: "post",
      path: "/api/v1/auth/webauthn/signup/begin",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      handler: signupBegin,
    },
    {
      method: "post",
      path: "/api/v1/auth/webauthn/signup/finish",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      middlewares: [validateBody(WebauthnSignupFinishSchema)],
      handler: signupFinish,
    },
    {
      method: "get",
      path: "/api/v1/auth/webauthn/credentials",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      handler: listCredentials,
    },

    {
      method: "delete",
      path: "/api/v1/auth/webauthn/credentials/:id",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      handler: deleteCredential,
    },
  ]);

  return router;
}
