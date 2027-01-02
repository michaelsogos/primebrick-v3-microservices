/**
 * Auth module — request/response DTOs and zod schemas.
 *
 * Consolidates the schemas that were previously inlined in `router.ts` so they
 * can be shared between the thin controllers and the services, and so the
 * contract is scannable in one place.
 *
 * Conventions:
 *   - `*BodySchema`   → validates `req.body` (use with `validateBody`).
 *   - `*QuerySchema`  → validates `req.query` (use with `validateQuery`).
 *   - `*ParamSchema`  → validates `req.params` (used inline in controllers).
 *   - `*Response`     → the JSON shape returned to the frontend (View).
 */

import { z } from "zod";
import { zBoundedInt } from "../../http/validation.js";
import { ListQueryBaseSchema } from "../../http/list-query.js";
import type { WithAuditableDisplayNames } from "@primebrick/dal-pg";
import { PasswordPolicy, passwordZodSchema } from "./password-policy.js";
import { displayNameSchema, idpNameSchema } from "./validation.js";

// --- Session (login / refresh / me) ---------------------------------------

export const LoginBodySchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});
export type LoginBody = z.infer<typeof LoginBodySchema>;

export const ProfileUpdateSchema = z
  .object({
    display_name: displayNameSchema(z.string()).optional(),
    email: z.string().email().optional(),
    avatar_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
    avatar_initials: z.string().min(1).optional(),
    /** Self-service editable — user can re-arm the enforcer on their own profile. */
    auth_method_enforcer_dismissed: z.boolean().optional(),
  })
  .strict();
export type ProfileUpdate = z.infer<typeof ProfileUpdateSchema>;

/** Response shape for `POST /api/v1/auth/login` (success case). */
export interface LoginSuccessResponse {
  success: true;
  user: {
    username: string;
    display_name: string;
    email: string;
    organization: string;
    expires_at: number;
    roles: Array<{ name: string; display_name: string; owner: string }>;
  };
}

// --- Admin user management ------------------------------------------------

export function makeCreateUserSchema(policy: PasswordPolicy) {
  return z.object({
    username: idpNameSchema(z.string()),
    password: passwordZodSchema(policy).optional(),
    display_name: displayNameSchema(z.string()),
    email: z.string().email(),
    roles: z.array(z.string()).optional(),
    avatar_initials: z.string().optional(),
    avatar_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
    idp_org: z.string().optional(),
    idp_is_admin: z.boolean().default(false),
    idp_is_verified: z.boolean().default(false),
    idp_email_verified: z.boolean().default(false),
    send_invitation: z.boolean().default(false),
  }).superRefine((data, ctx) => {
    // Password is required when send_invitation is false
    if (!data.send_invitation && !data.password) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["password"],
        message: "Password is required when send_invitation is false",
      });
    }
  });
}
export type CreateUserBody = z.infer<ReturnType<typeof makeCreateUserSchema>>;

// --- User profiles entity CRUD --------------------------------------------

export const UuidParamSchema = z.object({ uuid: z.string().uuid() });
export type UuidParam = z.infer<typeof UuidParamSchema>;

export const UserProfileAuditQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(50),
});
export type UserProfileAuditQuery = z.infer<typeof UserProfileAuditQuerySchema>;

export const UserUpdateBodySchema = z
  .object({
    display_name: displayNameSchema(z.string()).optional(),
    email: z.string().email().max(320).optional().or(z.literal("")),
    avatar_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
    avatar_initials: z.string().min(1).max(10).optional(),
    roles: z.array(z.string()).optional(),
    /** Admin-managed flag on the user profile (mirror only, never an auth gate) — editable on /update only. */
    idp_is_admin: z.boolean().optional(),
    /** Admin can re-arm the auth-method enforcer on legacy users. */
    auth_method_enforcer_dismissed: z.boolean().optional(),
    version: zBoundedInt(0, Number.MAX_SAFE_INTEGER),
  })
  .strict();
export type UserUpdateBody = z.infer<typeof UserUpdateBodySchema>;

export function makeChangePasswordSchema(policy: PasswordPolicy) {
  return z.object({
    newPassword: passwordZodSchema(policy),
  });
}

/**
 * Schema for self-service password change (authenticated user).
 * Requires both current_password (for verification) and newPassword.
 */
export function makeChangeOwnPasswordSchema(policy: PasswordPolicy) {
  return z.object({
    current_password: z.string().min(1, "Current password is required"),
    newPassword: passwordZodSchema(policy),
  });
}
export type ChangeOwnPasswordBody = z.infer<ReturnType<typeof makeChangeOwnPasswordSchema>>;
export type ChangePasswordBody = z.infer<ReturnType<typeof makeChangePasswordSchema>>;

// --- WebAuthn (passkey signin / signup / management) ----------------------

export const WebauthnSigninBeginSchema = z.object({
  /** Omit for discoverable login (passkey-only, no username). */
  username: z.string().optional(),
});
export type WebauthnSigninBeginBody = z.infer<typeof WebauthnSigninBeginSchema>;

export const WebauthnSigninFinishSchema = z.object({
  nonce: z.string().min(1),
  /** Serialized navigator.credentials.get() result (base64url-encoded fields). */
  credential: z.record(z.string(), z.unknown()),
});
export type WebauthnSigninFinishBody = z.infer<typeof WebauthnSigninFinishSchema>;

export const WebauthnSignupFinishSchema = z.object({
  nonce: z.string().min(1),
  /** Serialized navigator.credentials.create() result (base64url-encoded fields). */
  credential: z.record(z.string(), z.unknown()),
  /**
   * Optional User-Agent Client Hints `platformVersion` (e.g. "15.0.0")
   * captured by the FE via `navigator.userAgentData.getHighEntropyValues
   * (["platformVersion"])`. Used to distinguish Windows 10 from Windows 11
   * (the UA string alone reports "Windows NT 10.0" on both). Missing on
   * Firefox/Safari — the BE falls back to the generic "Windows".
   */
  platform_version: z.string().optional(),
});
export type WebauthnSignupFinishBody = z.infer<typeof WebauthnSignupFinishSchema>;

// --- MFA (TOTP enrollment + management) -----------------------------------

export const MfaEnrollFinishSchema = z.object({
  /** Enrollment token from enrollBegin (single-use, 5-minute TTL). */
  enrollment_token: z.string().min(1),
  /** 6-digit TOTP code from the user's authenticator app. */
  passcode: z.string().regex(/^\d{6}$/, "passcode must be 6 digits"),
  /**
   * W3.5-A custody proof — one of the recovery codes retyped verbatim.
   * Mandatory, never optional: the ceremony activates the factor only after
   * custody is proven (same security design as the KMS key custody ceremony).
   */
  recovery_echo: z.string().min(4).max(64),
  /** Optional user-given label (e.g. "Google Authenticator"). */
  label: z.string().max(100).optional(),
});
export type MfaEnrollFinishBody = z.infer<typeof MfaEnrollFinishSchema>;

export const MfaLoginVerifySchema = z.object({
  /** MFA challenge token from the login response (mfa_required branch). */
  mfa_challenge_token: z.string().min(1),
  /** UUID of the factor to use (from available_factors in the login response). */
  factor_id: z.string().min(1),
  /** 6-digit TOTP code, or a recovery code (lookup secret) — the shape IS the method. */
  code: z.string().min(6).max(64),
});
export type MfaLoginVerifyBody = z.infer<typeof MfaLoginVerifySchema>;

export const MfaChallengeRefreshSchema = z.object({
  /** Existing login challenge token (may be expired — signature is verified). */
  mfa_challenge_token: z.string().min(1),
});
export type MfaChallengeRefreshBody = z.infer<typeof MfaChallengeRefreshSchema>;

export const MfaStepUpInitiateSchema = z.object({
  /** The action being authorized (e.g. "delete", "change_password"). */
  action: z.string().min(1).max(50),
  /** The target resource being acted upon (e.g. "organizations", "user_profiles"). */
  target_resource: z.string().min(1).max(100),
});
export type MfaStepUpInitiateBody = z.infer<typeof MfaStepUpInitiateSchema>;

export const MfaStepUpVerifySchema = z.object({
  /** Step-up challenge token from the initiate response. */
  mfa_challenge_token: z.string().min(1),
  /** UUID of the factor to use. */
  factor_id: z.string().min(1),
  /** 6-digit TOTP code, or a recovery code (lookup secret) — the shape IS the method. */
  code: z.string().min(6).max(64),
});
export type MfaStepUpVerifyBody = z.infer<typeof MfaStepUpVerifySchema>;

// --- Entity /list query schemas (canonical QS contract — src/http/list-query.ts) ---

export const OrganizationListQuerySchema = ListQueryBaseSchema;
export type OrganizationListQueryInput = z.infer<typeof OrganizationListQuerySchema>;

export const RoleMappingListQuerySchema = ListQueryBaseSchema;
export type RoleMappingListQueryInput = z.infer<typeof RoleMappingListQuerySchema>;

export const UserProfileListQuerySchema = ListQueryBaseSchema;
export type UserProfileListQueryInput = z.infer<typeof UserProfileListQuerySchema>;

// --- Organization detail row / API DTO (previously in organizations_dal.ts) --

export type OrganizationDetailRow = WithAuditableDisplayNames<{
  uuid: string;
  idp_code: string;
  idp_owner?: string;
  idp_name?: string;
  display_name?: string;
  website_url?: string;
  avatar?: string;
  last_synced_at?: Date;
  user_count?: number;
  created_at: Date;
  created_by: string;
  updated_at: Date;
  updated_by: string;
  version: bigint;
  deleted_at?: Date;
  deleted_by?: string;
}>;

export type OrganizationDetailDto = Omit<
  OrganizationDetailRow,
  "created_at" | "updated_at" | "deleted_at" | "last_synced_at"
> & {
  created_at: string;
  updated_at: string;
  deleted_at?: string;
  last_synced_at?: string;
};

// --- Auth event row / API DTO (auth_events — non-auditable audit log) ------

export type AuthEventRow = {
  uuid: string;
  user_profile_uuid?: string;
  attempted_username?: string;
  event_type: string;
  event_at: Date;
  ip_address?: string;
  user_agent?: string;
  success: boolean;
  failure_reason?: string;
};

export type AuthEventDto = Omit<AuthEventRow, "event_at"> & {
  event_at: string;
};
