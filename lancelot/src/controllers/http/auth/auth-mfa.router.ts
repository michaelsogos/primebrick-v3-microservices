/**
 * auth-mfa.router — thin controller for MFA / 2FA (TOTP) endpoints.
 *
 * Endpoints:
 *   POST   /api/v1/auth/mfa/enroll/begin    → start TOTP enrollment (AUTHENTICATED_USER)
 *   POST   /api/v1/auth/mfa/enroll/finish   → complete TOTP enrollment (AUTHENTICATED_USER)
 *   GET    /api/v1/auth/mfa/factors         → list enrolled MFA factors (AUTHENTICATED_USER)
 *   DELETE /api/v1/auth/mfa/factors/:uuid   → remove an MFA factor (AUTHENTICATED_USER)
 *
 * The router contains NO business logic. All errors are thrown as `ApiError`
 * subclasses and converted to RFC 7807 by the centralized `errorHandler`.
 */

import type { RequestHandler, Response } from "express";
import { z } from "zod";

import { makeProtectedRouter } from "../../../http/protected-router.js";
import { registerRoutes } from "../../../http/define-route.js";
import { asyncHandler } from "../../../http/async-handler.js";
import { validateBody } from "../../../http/validation.js";
import { rbacHandler } from "../../../modules/auth/rbac.middleware.js";
import { Permission } from "@primebrick/sdk";
import { makeMfaService } from "./wiring.js";
import {
  MfaChallengeRefreshSchema,
  MfaEnrollFinishSchema,
  MfaLoginVerifySchema,
  MfaStepUpInitiateSchema,
  MfaStepUpVerifySchema,
} from "../../../modules/auth/dto.js";
import { UnauthorizedError } from "../../../http/api-errors.js";
import { setAuthCookies } from "../../../modules/auth/services/auth-session.service.js";
import { buildUserFromClaims } from "../../../modules/auth/services/auth-session.service.js";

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

const FactorUuidParamSchema = z.object({
  uuid: z.string().min(1),
});

/**
 * E4-W3 — factor management re-verifies the current password: the kratos
 * settings flow is session-bound and lancelot never retains kratos sessions
 * (a retained one would survive the consent revocation by construction).
 */
const CurrentPasswordBodySchema = z.object({
  current_password: z.string().min(1),
});

/**
 * Ratifica A — factor removal requires the second-factor proof too: the
 * measured kratos policy refuses aal1 sessions on settings post-enrollment.
 * `passcode` accepts the authenticator TOTP or a recovery (lookup) code.
 */
const FactorDeleteBodySchema = z.object({
  current_password: z.string().min(1),
  passcode: z.string().min(1),
});

export function authMfaRouter() {
  const router = makeProtectedRouter();
  const service = makeMfaService();

  const enrollBegin: RequestHandler = asyncHandler(async (req, res) => {
    const userUuid = requireUserUuid(req);
    const body = CurrentPasswordBodySchema.parse(req.body ?? {});
    const result = await service.enrollBegin(userUuid, body.current_password);
    res.json({ success: true, ...result });
  });

  const enrollFinish: RequestHandler = asyncHandler(async (req, res) => {
    const userUuid = requireUserUuid(req);
    const body = req.body as z.infer<typeof MfaEnrollFinishSchema>;
    const result = await service.enrollFinish(
      userUuid,
      body.enrollment_token,
      body.passcode,
      body.recovery_echo,
      body.label,
    );
    res.json(result);
  });

  const listFactors: RequestHandler = asyncHandler(async (req, res) => {
    const userUuid = requireUserUuid(req);
    const factors = await service.listFactors(userUuid);
    res.json({ success: true, factors });
  });

  const deleteFactor: RequestHandler = asyncHandler(async (req, res) => {
    const userUuid = requireUserUuid(req);
    const params = FactorUuidParamSchema.parse(req.params);
    const body = FactorDeleteBodySchema.parse(req.body ?? {});
    const result = await service.deleteFactor(userUuid, params.uuid, body.current_password, body.passcode);
    res.json(result);
  });

  /**
   * POST /api/v1/auth/mfa/verify — complete login MFA challenge.
   * PUBLIC (challenge-token gated, not session-gated). The user is not
   * authenticated yet — they just entered their password and got mfa_required.
   * On success, sets auth cookies (the Casdoor tokens were stashed server-side).
   */


  /**
   * POST /api/v1/auth/mfa/step-up/initiate — start a step-up MFA challenge.
   * Session-gated (requires authenticated user). Returns a challenge token +
   * available factors. The FE presents the TOTP input, then calls step-up/verify.
   */
  const stepUpInitiate: RequestHandler = asyncHandler(async (req, res) => {
    const userUuid = requireUserUuid(req);
    const body = req.body as z.infer<typeof MfaStepUpInitiateSchema>;
    const result = await service.mintStepUpChallenge(
      userUuid,
      body.action,
      body.target_resource,
    );
    res.json({
      success: true,
      mfa_challenge_token: result.mfa_challenge_token,
      available_factors: result.available_factors,
    });
  });

  /**
   * POST /api/v1/auth/mfa/step-up/verify — verify a step-up MFA challenge.
   * Session-gated. On success, returns a single-use action authorization token.
   * The FE must send this token in the X-MFA-Action-Authorization header when
   * calling the protected endpoint.
   */
  const stepUpVerify: RequestHandler = asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof MfaStepUpVerifySchema>;
    const result = await service.verifyStepUp(
      body.mfa_challenge_token,
      body.factor_id,
      body.code,
    );
    res.json({
      success: true,
      action_authorization_token: result.action_authorization_token,
      action: result.action,
      target_resource: result.target_resource,
    });
  });

  registerRoutes(router, [
    {
      method: "post",
      path: "/api/v1/auth/mfa/enroll/begin",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      handler: enrollBegin,
    },
    {
      method: "post",
      path: "/api/v1/auth/mfa/enroll/finish",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      middlewares: [validateBody(MfaEnrollFinishSchema)],
      handler: enrollFinish,
    },
    {
      method: "get",
      path: "/api/v1/auth/mfa/factors",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      handler: listFactors,
    },
    {
      method: "delete",
      path: "/api/v1/auth/mfa/factors/:uuid",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      handler: deleteFactor,
    },
    {
      method: "post",
      path: "/api/v1/auth/mfa/step-up/initiate",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      middlewares: [validateBody(MfaStepUpInitiateSchema)],
      handler: stepUpInitiate,
    },
    {
      method: "post",
      path: "/api/v1/auth/mfa/step-up/verify",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      middlewares: [validateBody(MfaStepUpVerifySchema)],
      handler: stepUpVerify,
    },
  ]);

  return router;
}
