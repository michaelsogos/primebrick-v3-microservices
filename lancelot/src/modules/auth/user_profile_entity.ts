/**
 * `user_profiles` — Primebrick-side mirror of authenticated identities.
 *
 * Why this table exists:
 *   - The IDP `sub` claim (referred to as `idp_code` here) is the only stable
 *     IDP-side identifier we receive in tokens, but it is **vendor-specific**
 *     and may leak deployment details (e.g. Casdoor `built-in/admin`).
 *   - To keep the API surface IDP-agnostic and to avoid leaking external IDs
 *     in audit fields (`created_by`, `updated_by`, ...), we generate our own
 *     internal `uuid` per user and use *only* that across the application.
 *
 * Resolution flow (auth middleware):
 *   1. Validate token / read gateway headers → obtain `idp_code`.
 *   2. Lookup `user_profiles` by `idp_code`.
 *   3. If missing, INSERT a new row with a fresh UUID (just-in-time provisioning).
 *   4. Attach `user_profiles.uuid` to `req.user.id`.
 *
 * Following the project rule that bigserial PKs are never exposed externally,
 * `id` is internal-only (joins, FKs); only `uuid` is ever surfaced via API.
 */


import type { UUID } from "@primebrick/dal-pg";
import {
  Column,
  Entity,
  PublicEntity,
  Key,
  Unique,
  SynchronizableField,
  SynchronizableFieldType,
  AuditTrail,
  EntityBase,
  Auditable,
  Deletable,
  Calculated,
} from "@primebrick/dal-pg";
import { Cached } from "@primebrick/sdk";

@PublicEntity("user_profiles")
@AuditTrail()
@Cached(300_000) // 5 min TTL — mutable (JIT provisioning, sync)
export class UserProfileEntity
  extends Deletable(Auditable(EntityBase)) {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  /**
   * IDP subject claim. Unique per IDP. We never expose this externally.
   * Length 255 covers Casdoor (`org/user`), Keycloak (uuid), Entra (oid).
   */
  @Unique()
  @Column({ length: 255, nullable: false })
  idp_code: string;

  @Column({ length: 320, nullable: true })
  email?: string;

  @Column({ length: 255, nullable: true })
  display_name?: string;

  @Column({ length: 7, nullable: true })
  avatar_color?: string;

  @Column({ length: 10, nullable: true })
  avatar_initials?: string;

  @Column({ pgType: "boolean", defaultSql: "false", nullable: false })
  idp_is_admin: boolean;

  @Column({ pgType: "jsonb", nullable: true })
  roles?: string[];

  @SynchronizableField(SynchronizableFieldType.LAST_SYNCED_AT)
  @Column({ nullable: true })
  last_synced_at?: Date;

  @Column({ length: 255, nullable: true })
  idp_org?: string;

  @Column({ length: 255, nullable: true })
  idp_username?: string;

  @Column({ pgType: "boolean", defaultSql: "false", nullable: false })
  idp_is_verified: boolean;

  @Column({ pgType: "boolean", defaultSql: "false", nullable: false })
  idp_email_verified: boolean;

  /** IDP issuer endpoint captured at creation — derived, never user input. */
  @Column({ length: 255, nullable: true })
  idp_issuer?: string;

  /** Suspension audit pair — suspension is NOT deletion: suspended rows are
   *  live records that fail auth resolution while surviving retention purge.
   *  `isForbidden` on the IDP derives as `suspended ∨ deleted` at every
   *  lifecycle transition. */
  @Column({ pgType: "timestamptz", nullable: true })
  suspended_at?: Date;

  @Column({ pgType: "uuid", nullable: true })
  suspended_by?: UUID;

  /** Live suspension flag — SQL projection of `suspended_at IS NOT NULL`.
   *  Drives row-action `visible_on` and the list badge; never writable. */
  @Calculated(`{self}.suspended_at IS NOT NULL`, { pgType: "boolean" })
  suspended?: boolean;








  /** Whether the user dismissed the auth method enforcer dialog (passkey/MFA prompt). */
  @Column({ pgType: "boolean", defaultSql: "false", nullable: false })
  auth_method_enforcer_dismissed: boolean;

  /** Set by the admin MFA reset (W3.5-C): the user MUST re-enroll a TOTP
   *  factor regardless of the org policy — the reset means the previous
   *  factor is gone/compromised. Cleared by the next successful enrollment.
   *  While up: dismiss of the enforcer is refused server-side. */
  @Column({ pgType: "boolean", defaultSql: "false", nullable: false })
  mfa_reenroll_required: boolean;

  /** Whether the user completed the welcome/onboarding flow. */
  @Column({ pgType: "boolean", defaultSql: "false", nullable: false })
  onboarding_completed: boolean;
}
