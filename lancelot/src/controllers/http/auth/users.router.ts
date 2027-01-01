/**
 * users.router — thin controller for admin user management.
 *
 * Endpoints:
 *   POST   /api/v1/auth/users                        → create user (Casdoor + local)
 *   PUT    /api/v1/auth/users/:uuid                  → update user profile (Casdoor sync)
 *   DELETE /api/v1/auth/users/:uuid?version=N        → soft-delete user (Casdoor disable FIRST — critical)
 *   POST   /api/v1/auth/users/:uuid/restore?version=N → restore user (local first, then Casdoor re-enable — critical)
 *   POST   /api/v1/auth/users/:uuid/change-password  → change password (Casdoor)
 *
 * All user lifecycle/credential operations live here (AUTH module surface).
 * `/api/v1/entities/user_profile` is read-only (meta / list / :uuid / :audit).
 *
 * The router contains NO business logic: it parses the request, calls
 * `UserService`, and shapes the JSON response. All errors are thrown as
 * `ApiError` subclasses and converted to RFC 7807 by the centralized
 * `errorHandler`.
 */

import type { RequestHandler } from "express";
import { z } from "zod";

import { makeProtectedRouter } from "../../../http/protected-router.js";
import { registerRoutes } from "../../../http/define-route.js";
import { asyncHandler } from "../../../http/async-handler.js";
import { validateBody } from "../../../http/validation.js";
import { rbacHandler } from "../../../modules/auth/rbac.middleware.js";
import { Permission } from "@primebrick/sdk";
import { makeUserService } from "./wiring.js";
import { makeCreateUserSchema, UserUpdateBodySchema, makeChangePasswordSchema, type CreateUserBody, type ChangePasswordBody } from "../../../modules/auth/dto.js";
import { ValidationError } from "../../../http/api-errors.js";
import {
  entityWriteBody,
  assertTranslationsPermission,
  runEntityWrite,
  requireVersionQuery,
} from "../../../http/entity-write.js";
import { requireMfaStepUp } from "../../../modules/auth/mfa-step-up.middleware.js";

// Write-payload standard: `{entity, translations?}` (src/http/entity-write.ts)
const UserUpdateBodySchemaWrapped = entityWriteBody(UserUpdateBodySchema);

const UuidSchema = z.string().uuid();

/** W3.5-C — admin MFA reset payload: the operator's reason is mandatory
 *  (it lands verbatim in the security-plane evidence) and the passkey flag
 *  is an explicit boolean, never defaulted server-side — the dialog ships
 *  it pre-checked, the API refuses ambiguity. Validation rides BEFORE the
 *  step-up middleware in the route's middleware chain: a malformed request
 *  must never burn the operator's single-use action token. */
const ResetMfaBodySchema = z.object({
  reason: z.string().trim().min(1).max(500),
  include_passkeys: z.boolean(),
});


function requireValidUuid(uuid: unknown): string {
  const parsed = UuidSchema.safeParse(uuid);
  if (!parsed.success) {
    throw new ValidationError("User UUID is required and must be a valid UUID", { internal_code: "INVALID_UUID" });
  }
  return parsed.data;
}

export function usersRouter() {
  const router = makeProtectedRouter();
  const service = makeUserService();

  const create: RequestHandler = asyncHandler(async (req, res) => {
    // Load the active password policy from DB and build the schema dynamically.
    const policy = await service.getPasswordPolicy();
    const schema = makeCreateUserSchema(policy);
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        type: '/errors/validation-error',
        title: 'Validation error',
        status: 400,
        detail: 'Request validation failed',
        severity: 'HIGH' as const,
        internal_code: 'VALIDATION_ERROR',
        instance: req.path,
        extra: {
          issues: parsed.error.issues.map((i) => ({
            path: i.path.join("."),
            code: i.code,
            message: i.message,
          })),
        },
      });
      return;
    }
    const { profile, invitation_uuid } = await service.createUser(parsed.data as CreateUserBody);
    res.status(201).json({ success: true, profile, invitation_uuid });
  });

  const update: RequestHandler = asyncHandler(async (req, res) => {
    const uuid = requireValidUuid(req.params.uuid);
    const body = req.body as z.infer<typeof UserUpdateBodySchemaWrapped>;
    assertTranslationsPermission(req, body.translations);
    const updated = await runEntityWrite(
      body.translations,
      (tx) => service.updateUserProfile(uuid, body.entity, tx),
    );
    res.json(updated);
  });

  const remove: RequestHandler = asyncHandler(async (req, res) => {
    const uuid = requireValidUuid(req.params.uuid);
    // Caller-observed version (ERR02 → 400 VERSION_REQUIRED if absent).
    const version = requireVersionQuery(req);
    res.json(await service.deleteUser(uuid, version));
  });

  const restore: RequestHandler = asyncHandler(async (req, res) => {
    const uuid = requireValidUuid(req.params.uuid);
    const version = requireVersionQuery(req);
    res.json(await service.restoreUser(uuid, version));
  });

  const suspend: RequestHandler = asyncHandler(async (req, res) => {
    const uuid = requireValidUuid(req.params.uuid);
    const version = requireVersionQuery(req);
    res.json(await service.suspendUser(uuid, version));
  });

  const reactivate: RequestHandler = asyncHandler(async (req, res) => {
    const uuid = requireValidUuid(req.params.uuid);
    const version = requireVersionQuery(req);
    res.json(await service.reactivateUser(uuid, version));
  });

  const changePassword: RequestHandler = asyncHandler(async (req, res) => {
    const uuid = requireValidUuid(req.params.uuid);
    // Load the active password policy from DB and build the schema dynamically.
    const policy = await service.getPasswordPolicy();
    const schema = makeChangePasswordSchema(policy);
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        type: '/errors/validation-error',
        title: 'Validation error',
        status: 400,
        detail: 'Request validation failed',
        severity: 'HIGH' as const,
        internal_code: 'VALIDATION_ERROR',
        instance: req.path,
        extra: {
          issues: parsed.error.issues.map((i) => ({
            path: i.path.join("."),
            code: i.code,
            message: i.message,
          })),
        },
      });
      return;
    }
    const { newPassword } = parsed.data as ChangePasswordBody;
    const result = await service.changePassword(uuid, newPassword);
    res.json(result);
  });

  const resetMfa: RequestHandler = asyncHandler(async (req, res) => {
    const uuid = requireValidUuid(req.params.uuid);
    const version = requireVersionQuery(req);
    const { reason, include_passkeys } = req.body as z.infer<typeof ResetMfaBodySchema>;
    res.json(await service.resetUserMfa(uuid, version, reason, include_passkeys));
  });

  registerRoutes(router, [
    {
      method: "post",
      path: "/api/v1/auth/users",
      permission: rbacHandler([Permission.USER_PROFILE_CREATE_SINGLE]),
      handler: create,
    },
    {
      method: "put",
      path: "/api/v1/auth/users/:uuid",
      permission: rbacHandler([Permission.USER_PROFILE_UPDATE_SINGLE]),
      middlewares: [validateBody(UserUpdateBodySchemaWrapped)],
      handler: update,
    },
    {
      method: "delete",
      path: "/api/v1/auth/users/:uuid",
      permission: rbacHandler([Permission.USER_PROFILE_DELETE_SINGLE]),
      handler: remove,
    },
    {
      method: "post",
      path: "/api/v1/auth/users/:uuid/restore",
      permission: rbacHandler([Permission.USER_PROFILE_RESTORE_SINGLE]),
      handler: restore,
    },
    {
      method: "post",
      path: "/api/v1/auth/users/:uuid/suspend",
      permission: rbacHandler([Permission.AUTHENTICATED_ADMIN]),
      handler: suspend,
    },
    {
      method: "post",
      path: "/api/v1/auth/users/:uuid/reactivate",
      permission: rbacHandler([Permission.AUTHENTICATED_ADMIN]),
      handler: reactivate,
    },
    {
      method: "post",
      path: "/api/v1/auth/users/:uuid/change-password",
      permission: rbacHandler([Permission.AUTHENTICATED_ADMIN]),
      handler: changePassword,
    },
    {
      method: "post",
      path: "/api/v1/auth/users/:uuid/reset-mfa",
      permission: rbacHandler([Permission.AUTHENTICATED_ADMIN]),
      middlewares: [validateBody(ResetMfaBodySchema), requireMfaStepUp("reset_mfa", "user_profiles")],
      handler: resetMfa,
    },
  ]);

  return router;
}
