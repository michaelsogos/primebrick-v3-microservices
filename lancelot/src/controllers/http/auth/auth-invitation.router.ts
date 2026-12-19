/**
 * auth-invitation.router — thin controller for the user onboarding/welcome flow.
 *
 * Endpoints:
 *   POST   /api/v1/auth/invitations/:uuid/revoke  → revoke invitation (ADMIN)
 *   POST   /api/v1/auth/invitations/:uuid/resend  → resend invitation (ADMIN)
 *
 * The PUBLIC welcome/otp + login-alert endpoints migrated onto the SDK route
 * factory (S4 — security-auth-bruteforce-hardening): see auth-credentialed.routes.ts.
 *
 * The router contains NO business logic. All errors are thrown as `ApiError`
 * subclasses and converted to RFC 7807 by the centralized `errorHandler`.
 *
 * Security notes:
 *   - Public welcome endpoints return only boolean/flag fields, never the
 *     user's email or other PII.
 *   - The welcome page (FE) sets `Referrer-Policy: no-referrer` and uses
 *     URL fragment (`#token=...`) so the token never leaks via Referer/logs.
 *   - IP rate limiting for public endpoints is configured at the infra level
 *     (see plan note — deferred to final hardening pass).
 */

import type { RequestHandler } from "express";
import { z } from "zod";

import { makeProtectedRouter } from "../../../http/protected-router.js";
import { registerRoutes } from "../../../http/define-route.js";
import { asyncHandler } from "../../../http/async-handler.js";
import { validateBody } from "../../../http/validation.js";
import { rbacHandler } from "../../../modules/auth/rbac.middleware.js";
import { Permission } from "@primebrick/sdk";
import { makeInvitationService } from "./wiring.js";

// ─── Zod schemas ─────────────────────────────────────────────────────────────

const VerifyTokenSchema = z.object({
  token: z.string().min(1, "Token is required"),
});

const SendOtpSchema = z.object({
  token: z.string().min(1, "Token is required"),
});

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

// ─── Service factory ─────────────────────────────────────────────────────────


// ─── Router ──────────────────────────────────────────────────────────────────

export function authInvitationRouter() {
  const router = makeProtectedRouter();
  const service = makeInvitationService();

  // ─── Public welcome endpoints ──────────────────────────────────────────────





  // ─── Admin invitation management endpoints ─────────────────────────────────

  /**
   * POST /api/v1/auth/invitations/:uuid/revoke
   * Revoke a pending invitation.
   */
  const revokeInvitation: RequestHandler = asyncHandler(async (req, res) => {
    const uuid = String(req.params.uuid);
    await service.revokeInvitation(uuid);
    res.json({ success: true });
  });

  /**
   * POST /api/v1/auth/invitations/:uuid/resend
   * Resend an invitation — generates a new token and sends a new email.
   */
  const resendInvitation: RequestHandler = asyncHandler(async (req, res) => {
    const uuid = String(req.params.uuid);
    await service.resendInvitation(uuid);
    res.json({ success: true });
  });


  // ─── Route registration ────────────────────────────────────────────────────

  registerRoutes(router, [
    {
      method: "post",
      path: "/api/v1/auth/invitations/:uuid/revoke",
      permission: rbacHandler([Permission.USER_PROFILE_UPDATE_SINGLE]),
      handler: revokeInvitation,
    },
    {
      method: "post",
      path: "/api/v1/auth/invitations/:uuid/resend",
      permission: rbacHandler([Permission.USER_PROFILE_UPDATE_SINGLE]),
      handler: resendInvitation,
    },
  ]);

  return router;
}
