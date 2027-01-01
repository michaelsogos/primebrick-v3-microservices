/**
 * MfaService — business logic for MFA / 2FA (TOTP only in v1).
 *
 * Owns:
 *   - Casdoor MFA endpoint proxying (initiate → verify → enable → delete)
 *   - PG mirror tracking (`user_mfa_factors` table)
 *   - TOTP code generation (for the `enable` step, which requires a fresh passcode)
 *   - `has_mfa` flag computation (used by GET /api/v1/auth/me)
 *
 * The service is request-context-free. It returns plain result objects; the
 * controller is responsible for shaping the JSON response. Errors are thrown
 * as `ApiError` subclasses.
 *
 * TOTP generation:
 *   The `enable` Casdoor endpoint requires a fresh TOTP passcode (not just the
 *   secret + recovery codes). The BE generates the passcode from the secret
 *   using a minimal RFC 6238 implementation (SHA1, 6 digits, 30s step).
 *   No external TOTP library is needed — Casdoor does the actual verification
 *   during login/step-up; the BE only generates a code during enrollment.
 *
 * Multi-instance note:
 *   This service is stateless (no in-memory maps). All state is in PG or Casdoor.
 */

import { SignJWT, jwtVerify, type JWTPayload } from "jose";

import { isAuthMethodAvailable, runAsSystem, getVaultSecrets, extJsonParse } from "@primebrick/sdk";
import { getCachePort } from "../../../cache/cache-port-holder.js";
import { getAuthConfig } from "../config.js";
import { getConfigEntriesService } from "./config-entries.service.js";
import { getOryConfig, type OryConfig } from "./ory/ory-config.js";
import {
  makeKratosJar,
  reverifyPasswordSession,
  openSettingsFlow,
  openSettingsFlowResilient,
  submitSettingsFlow,
  flowNodes,
  nodeByName,
  csrfOf,
  flowErrorTexts,
  extractTotpEnrollmentSurface,
  extractLookupSecrets,
  stepUpSessionToAal2,
  type KratosJarState,
} from "./ory/kratos-flows.js";
import { loadKratosSession } from "./ory/kratos-session-stash.js";
import { getUserService } from "./user.service.js";
import { CasdoorService } from "./casdoor.service.js";
import { DomainService } from "../../../db/domain-service.js";
import { UserMfaFactorEntity, MfaFactorType } from "../user_mfa_factor_entity.js";
import { MfaActionAuthorizationEntity } from "../mfa_action_authorization_entity.js";
import { VaultEntryRefEntity } from "../vault_entry_ref_entity.js";
import { VaultUserKeyRefEntity } from "../vault_user_key_ref_entity.js";
import { depositRecoveryCodes, type VaultDepositPorts } from "./vault-deposit.js";
import { requireActor } from "@primebrick/sdk";
import { field, Filter, 
  DAL_NOW,
  type DalNow,
} from "@primebrick/dal-pg";
import {
  signMfaChallengeToken,
  verifyMfaChallengeToken,
  verifyMfaChallengeTokenSignature,
  type MfaChallengePayload,
} from "../mfa-challenge-token.js";
import { encrypt, decrypt } from "../crypto-helpers.js";
import { getAuthEventsService, type AuthRequestContext } from "./auth-events.service.js";
import {
  ApiError,
  UnauthorizedError,
  NotFoundError,
} from "../../../http/api-errors.js";
import { sha256Hex, hmacSha1Bytes } from "../../../crypto-utils.js";

// --- TOTP (RFC 6238) ------------------------------------------------------

/**
 * Decode a Base32 string (RFC 4648, no padding) into a Buffer.
 * Used to decode the TOTP secret returned by Casdoor.
 */
function base32Decode(secret: string): Uint8Array {
  const cleaned = secret.replace(/\s/g, "").replace(/=+$/, "").toUpperCase();
  const lookup = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits: string[] = [];
  for (const c of cleaned) {
    const idx = lookup.indexOf(c);
    if (idx === -1) throw new Error(`Invalid base32 char: ${c}`);
    bits.push(idx.toString(2).padStart(5, "0"));
  }
  const allBits = bits.join("");
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= allBits.length; i += 8) {
    bytes.push(parseInt(allBits.slice(i, i + 8), 2));
  }
  return new Uint8Array(bytes);
}

/**
 * Generate a TOTP code (RFC 6238) from a Base32-encoded secret.
 * - Algorithm: SHA1 (matches Casdoor's TOTP default)
 * - Digits: 6
 * - Time step: 30 seconds
 */
export function generateTotp(secret: string, timeStep = 30, digits = 6, stepOffset = 0): string {
  const key = base32Decode(secret);
  const counter = Math.floor(Date.now() / 1000 / timeStep) + stepOffset;
  const buf = new Uint8Array(8);
  new DataView(buf.buffer).setBigUint64(0, BigInt(counter), false);
  const hmac = hmacSha1Bytes(key, buf);
  const offset = hmac[hmac.length - 1] & 0xf;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return (code % 10 ** digits).toString().padStart(digits, "0");
}

// --- Result types ---------------------------------------------------------

export interface MfaEnrollBeginResult {
  /** Enrollment session token — passed to enrollFinish. */
  enrollment_token: string;
  /** Base32 TOTP secret — show to user as QR code + manual entry. */
  secret: string;
  /** In-perimeter QR image (kratos-emitted data-uri) — rendered directly, never re-encoded. */
  qr_image_data_uri: string;
  /** Recovery codes (single-use, for account recovery if device is lost). */
  recovery_codes: string[];
}

export interface MfaEnrollFinishResult {
  success: true;
  /** UUID of the newly enrolled MFA factor in PG. */
  factor_uuid: string;
}

export interface MfaFactorInfo {
  uuid: string;
  factor_type: string;
  label: string | null;
  is_enabled: boolean;
  is_preferred: boolean;
  last_used_at: string | null;
  created_at: string;
}

// --- Enrollment session stash (in-memory, single-instance) ----------------
//
// The initiate → verify → enable flow requires the BE to remember the secret
// + recovery codes between the begin and finish calls. This is an in-memory
// map keyed by a random enrollment token, with a 5-minute TTL.
//
// NOTE: Single-instance only. For multi-instance BE deployments, replace with
// a shared store (Redis). Same pattern as WebauthnService.sessionRelay.

interface EnrollmentEntry {
  user_uuid: string;
  secret: string;
  recovery_codes: string[];
  casdoor_mfa_type: string;
  expires_at: number;
  // W3.5-A ceremony commit tracking — the custody confirmation is the FIRST
  // commit, the TOTP activation the LAST. Measured on the engine: re-confirm
  // of an already-confirmed lookup batch answers 400, so the retry path must
  // never blindly re-submit the confirmation — this flag is the guard.
  lookup_confirmed?: boolean;
  // W3.5-A — the ceremony rides TWO parallel settings flows (measured: the
  // TOTP surface is flow-scoped and any state-success submit regenerates it
  // — so the custody confirm and the activation must never share a flow, or
  // the secret the user scanned dies mid-ceremony):
  //   · the CODES flow — regen at begin, custody confirm at finish;
  //   · the TOTP flow — surface extraction at begin, activation at finish.
  session_token: string;
  codes_flow_id: string;
  codes_jar_state: KratosJarState;
  codes_csrf: string;
  totp_flow_id: string;
  totp_jar_state: KratosJarState;
  totp_csrf: string;
}

const ENROLLMENT_TTL_MS = 5 * 60 * 1000; // 5 minutes
const enrollmentStash = new Map<string, EnrollmentEntry>();

function stashEnrollment(
  userUuid: string,
  secret: string,
  recoveryCodes: string[],
  casdoorMfaType: string,
  flowState: {
    session_token: string;
    codes_flow_id: string;
    codes_jar_state: KratosJarState;
    codes_csrf: string;
    totp_flow_id: string;
    totp_jar_state: KratosJarState;
    totp_csrf: string;
  },
): string {
  const token = crypto.randomUUID();
  enrollmentStash.set(token, {
    user_uuid: userUuid,
    secret,
    recovery_codes: recoveryCodes,
    casdoor_mfa_type: casdoorMfaType,
    expires_at: Date.now() + ENROLLMENT_TTL_MS,
    ...flowState,
  });
  return token;
}

function peekEnrollment(token: string): EnrollmentEntry | null {
  const entry = enrollmentStash.get(token);
  if (!entry) return null;
  if (Date.now() > entry.expires_at) {
    enrollmentStash.delete(token);
    return null;
  }
  return entry;
}

function dropEnrollment(token: string): void {
  enrollmentStash.delete(token);
}

// Periodic cleanup of expired entries (every 10 minutes)
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of enrollmentStash) {
    if (now > entry.expires_at) enrollmentStash.delete(key);
  }
  for (const [key, entry] of tokenStash) {
    if (now > entry.expires_at) tokenStash.delete(key);
  }
}, 10 * 60 * 1000).unref();

// --- Login challenge token stash (Redis, in-memory fallback) ---------------
//
// When login() detects the user has MFA factors, the Casdoor tokens are stashed
// keyed by the challenge token's jti. On verifyAtLogin() success, the tokens
// are popped and set as auth cookies.
//
// Primary store is Redis (via CachePort, key `mfa:challenge:{jti}`, TTL 5 min)
// so the stash survives BE restarts and is shared across instances. When Redis
// is not configured/unreachable (cache disabled, best-effort), an in-memory
// Map is used instead — the system stays valid without Redis, with the same
// semantics as before (single-instance only).
//
// NOTE: pop/move are get+del, not atomic GETDEL/RENAME — a multi-instance race
// could let two concurrent verifies both read the entry. Acceptable: the OTP
// check is the gate and the window is milliseconds.

interface TokenStashEntry {
  tokens: {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  };
  expires_at: number;
}

const TOKEN_STASH_TTL_MS = 5 * 60 * 1000; // 5 minutes
const TOKEN_STASH_KEY_PREFIX = "mfa:challenge:";
const tokenStash = new Map<string, TokenStashEntry>();

async function stashTokens(jti: string, tokens: TokenStashEntry["tokens"]): Promise<void> {
  const cache = getCachePort();
  if (cache) {
    await cache.set(TOKEN_STASH_KEY_PREFIX + jti, { tokens }, TOKEN_STASH_TTL_MS);
    return;
  }
  tokenStash.set(jti, { tokens, expires_at: Date.now() + TOKEN_STASH_TTL_MS });
}

async function popTokens(jti: string): Promise<TokenStashEntry["tokens"] | null> {
  const cache = getCachePort();
  if (cache) {
    const entry = await cache.get<Pick<TokenStashEntry, "tokens">>(TOKEN_STASH_KEY_PREFIX + jti);
    if (!entry) return null;
    await cache.del(TOKEN_STASH_KEY_PREFIX + jti);
    // extJson round-trip yields integers as bigint — expires_in must be a
    // plain number for downstream math (e.g. cookie maxAge).
    return { ...entry.tokens, expires_in: Number(entry.tokens.expires_in) };
  }
  const entry = tokenStash.get(jti);
  if (!entry) return null;
  tokenStash.delete(jti);
  if (Date.now() > entry.expires_at) return null;
  return entry.tokens;
}

/**
 * Move a stashed-token entry from an old challenge jti to a new one,
 * refreshing its TTL. Returns false when the entry is missing or expired.
 */
async function moveTokens(oldJti: string, newJti: string): Promise<boolean> {
  const cache = getCachePort();
  if (cache) {
    const entry = await cache.get<Pick<TokenStashEntry, "tokens">>(TOKEN_STASH_KEY_PREFIX + oldJti);
    if (!entry) return false;
    await cache.del(TOKEN_STASH_KEY_PREFIX + oldJti);
    await cache.set(TOKEN_STASH_KEY_PREFIX + newJti, entry, TOKEN_STASH_TTL_MS);
    return true;
  }
  const entry = tokenStash.get(oldJti);
  if (!entry) return false;
  tokenStash.delete(oldJti);
  if (Date.now() > entry.expires_at) return false;
  tokenStash.set(newJti, { tokens: entry.tokens, expires_at: Date.now() + TOKEN_STASH_TTL_MS });
  return true;
}

// --- Service --------------------------------------------------------------

export class MfaService extends DomainService<Record<string, unknown>> {
  constructor(
    private casdoor: CasdoorService,
  ) {
    // The service owns `user_mfa_factors` + `mfa_action_authorizations` —
    // `svc` is bound to the factors entity; action-authz queries use
    // `this.dal` directly (one inherited svc per service).
    super({
      entity: UserMfaFactorEntity,
      list: {
        searchableKeys: ["label"],
        filterableKeys: new Set(["user_profile_uuid", "factor_type", "is_enabled", "is_preferred"]),
        defaultSort: { key: "created_at", dir: "desc" },
      },
    });
  }

  // --- user_mfa_factors (absorbed from user_mfa_factors_dal.ts) --------------

  /** Insert a new MFA factor row after successful enrollment. */
  private async createFactor(data: {
    user_profile_uuid: string;
    factor_type: MfaFactorType;
    casdoor_mfa_type?: string;
    totp_secret_encrypted: string | null;
    label?: string;
    is_enabled: boolean;
    is_preferred: boolean;
  }): Promise<string> {
    const row = await this.svc.create({
      user_profile_uuid: data.user_profile_uuid,
      factor_type: data.factor_type,
      casdoor_mfa_type: data.casdoor_mfa_type,
      totp_secret_encrypted: data.totp_secret_encrypted,
      label: data.label,
      is_enabled: data.is_enabled,
      is_preferred: data.is_preferred,
    });
    return row.uuid as string;
  }

  /** Find a factor by UUID. Returns null if not found. */
  private async findFactorByUuid(uuid: string): Promise<UserMfaFactorEntity | null> {
    return this.svc.get(uuid, { throwIfNotFound: false }) as Promise<UserMfaFactorEntity | null>;
  }

  /** Find all factors for a user profile (by user_profile_uuid). */
  private async findFactorsByUserProfileUuid(userProfileUuid: string): Promise<UserMfaFactorEntity[]> {
    const rows = await this.svc.query<UserMfaFactorEntity>(
      null,
      {
        filters: [
          Filter.fieldValue(field(UserMfaFactorEntity, "user_profile_uuid" as any), "=", userProfileUuid),
        ],
      },
    );
    return rows as UserMfaFactorEntity[];
  }

  /**
   * Find enabled factors for a user profile (by user_profile_uuid).
   * Used by login MFA and step-up MFA to determine available challenges.
   */
  async findEnabledFactorsByUserProfileUuid(userProfileUuid: string): Promise<UserMfaFactorEntity[]> {
    const rows = await this.svc.query<UserMfaFactorEntity>(
      null,
      {
        filters: [
          Filter.fieldValue(field(UserMfaFactorEntity, "user_profile_uuid" as any), "=", userProfileUuid),
          Filter.fieldValue(field(UserMfaFactorEntity, "is_enabled" as any), "=", true),
        ],
      },
    );
    return rows as UserMfaFactorEntity[];
  }

  /**
   * Count enabled factors for a user profile.
   * Used by the has_mfa flag in GET /api/v1/auth/me.
   */
  async countEnabledFactorsByUserProfileUuid(userProfileUuid: string): Promise<number> {
    const rows = await this.findEnabledFactorsByUserProfileUuid(userProfileUuid);
    return rows.length;
  }

  /**
   * Update a factor (e.g. set last_used_at, is_preferred, is_enabled).
   * `version` is required for optimistic concurrency (auditable entity).
   */
  private async updateFactor(uuid: string, data: Partial<Pick<UserMfaFactorEntity, "label" | "is_enabled" | "is_preferred" | "version">> & { last_used_at?: Date | DalNow }): Promise<void> {
    // Strict version contract: callers always carry the observed version
    // (the factor is loaded earlier in the flow). A missing version lets
    // the update's version guard throw MissingVersionError (ERR02) — we never
    // manufacture one by re-reading the row.
    await this.svc.update(uuid, { ...data } as Record<string, unknown> & { version: bigint });
  }

  /**
   * Clear the preferred flag for all factors of a user.
   * Used before setting a new preferred factor.
   */
  private async clearPreferredFactorsForUser(userProfileUuid: string): Promise<void> {
    const factors = await this.findFactorsByUserProfileUuid(userProfileUuid);
    for (const f of factors) {
      if (f.is_preferred) {
        await this.svc.update(f.uuid, {
          is_preferred: false,
          version: f.version,
        });
      }
    }
  }

  /**
   * Delete EVERY factor row of a user — the admin-reset mirror cleanup
   * (W3.5-C). Physical purge like the single-factor path (the table carries
   * no tombstone column by design). ALL rows die, enabled or not: after the
   * kratos credential deletion every mirror is dangling, never only the
   * enabled ones.
   */
  async deleteAllFactorsForUserProfile(userProfileUuid: string): Promise<void> {
    const rows = await this.svc.query<UserMfaFactorEntity>(
      null,
      {
        filters: [
          Filter.fieldValue(field(UserMfaFactorEntity, "user_profile_uuid" as any), "=", userProfileUuid),
        ],
      },
    );
    for (const row of rows as UserMfaFactorEntity[]) {
      await this.svc.purge(row.uuid, row.version);
    }
  }

  /**
   * Delete a factor by UUID.
   * Uses hardDelete (physical DELETE) because user_mfa_factors has no soft-delete
   * column (no @DeletableField). MFA factors are removed completely when deleted.
   */
  private async deleteFactorByUuid(uuid: string): Promise<void> {
    const existing = await this.findFactorByUuid(uuid);
    if (existing) {
      await this.svc.purge(existing.uuid, existing.version);
    }
  }

  // --- mfa_action_authorizations (absorbed from mfa_action_authorizations_dal.ts) ---

  /**
   * Create a new action authorization record — a single-use action
   * authorization token minted when the user completes step-up MFA.
   */
  private async createActionAuthorization(data: {
    jti: string;
    user_profile_uuid: string;
    action: string;
    target_resource: string;
    token_hash: string;
    expires_at: Date;
  }): Promise<void> {
    // created_by/updated_by stamp via the resolved session actor.
    // Cross-entity door: `this.svc` is bound to UserMfaFactorEntity — writing
    // through it routes the authorization payload at the wrong table (the
    // ab61a9b consolidation regression). The authorization entity is the
    // only correct target.
    await this.svcFor(MfaActionAuthorizationEntity).create({
      jti: data.jti,
      user_profile_uuid: data.user_profile_uuid,
      action: data.action,
      target_resource: data.target_resource,
      token_hash: data.token_hash,
      expires_at: data.expires_at,
    });
  }

  /**
   * Find an action authorization by its JWT jti.
   * Returns null if not found.
   */
  private async findActionAuthorizationByJti(jti: string): Promise<MfaActionAuthorizationEntity | null> {
    return this.svcFor(MfaActionAuthorizationEntity).find<MfaActionAuthorizationEntity>(
      null,
      {
        filters: [
          Filter.fieldValue(field(MfaActionAuthorizationEntity, "jti" as any), "=", jti),
        ],
        throwIfNotFound: false,
      },
    );
  }

  /**
   * Mark an action authorization as used (consumed by the middleware).
   * Sets `used_at` to now(). This enforces single-use — replay attempts
   * will find `used_at !== null` and be rejected.
   */
  private async markActionAuthorizationUsed(jti: string): Promise<void> {
    const existing = await this.findActionAuthorizationByJti(jti);
    if (!existing) return;
    // Match by uuid — the row was just read by jti, equivalent and strict.
    await this.svcFor(MfaActionAuthorizationEntity).update(existing.uuid, {
      used_at: DAL_NOW,
      version: existing.version,
    });
  }

  /**
   * Delete expired action authorization records.
   * Called periodically for cleanup (same pattern as sessionRelay cleanup).
   */
  async deleteExpiredActionAuthorizations(): Promise<number> {
    const expired = (await this.svcFor(MfaActionAuthorizationEntity).query<MfaActionAuthorizationEntity>(
      null,
      {
        filters: [
          Filter.expr(
            { sql: "expires_at" },
            "<",
            { sql: "now() - interval '1 hour'" },
          ),
        ],
      },
    )) as MfaActionAuthorizationEntity[];
    if (expired.length === 0) return 0;
    const res = (await this.svc.bulkPurge(
      expired.map((e) => ({ uuid: e.uuid, version: e.version })),
    )) as { affected: number };
    return res.affected;
  }

  /**
   * Require MFA to be enabled in config. Throws 503 if disabled.
   */
  private async requireMfaEnabled() {
    const cfg = getAuthConfig();
    if (!isAuthMethodAvailable(cfg.mfa_policy)) {
      throw new ApiError(
        "/errors/mfa-disabled",
        "MFA is not enabled on this server",
        503,
        "The MFA / 2FA system is disabled in this deployment (mfa_policy is off).",
        { internal_code: "MFA_DISABLED", severity: "MEDIUM" },
      );
    }
    return cfg;
  }

  /**
   * Get the MFA challenge signing secret — vault custody ONLY
   * (arch-vault-kms V2, generate-pure class): the boot generates fresh
   * material and seals it; the plaintext never lives in config and the
   * write-back auto-generation that used to persist it here is dead.
   * Fail-closed: a missing secret throws naming the key — a challenge
   * signed with guesswork would be worse than no challenge.
   */
  private async getMfaChallengeSecret(): Promise<string> {
    return getVaultSecrets().require("mfa_challenge_signing_secret");
  }

  /**
   * Get the MFA challenge token TTL from the DB.
   * Falls back to 300 seconds (5 minutes) if missing.
   */
  private async getMfaChallengeTtl(): Promise<number> {
    const row = await getConfigEntriesService().findByKey("mfa_challenge_token_ttl_seconds");
    if (!row || !row.value) return 300;
    const ttl = parseInt(row.value, 10);
    return isNaN(ttl) ? 300 : ttl;
  }

  /**
   * Assert the user's profile exists, then return its public uuid.
   * Throws 404 if the profile doesn't exist.
   */
  private async resolveProfileUuid(userUuid: string): Promise<string> {
    const profile = await getUserService().getByUuid(userUuid);
    if (!profile) {
      throw new NotFoundError("User profile not found", {
        internal_code: "USER_PROFILE_NOT_FOUND",
      });
    }
    return userUuid;
  }

  /**
   * Resolve the Casdoor owner/name for a user.
   * The owner is the user's `idp_org` (or the default org from config).
   * The name is the user's `idp_username` (or `idp_code` as fallback).
   */
  /**
   * The ory engine config or a loud 503 — MFA management on the ory chain is
   * impossible when the deployment is not ory-engined (era boundary).
   */
  private async requireOryEngine(): Promise<OryConfig> {
    const oryCfg = await getOryConfig();
    if (!oryCfg) {
      throw new ApiError(
        "/errors/ory-not-configured",
        "Identity engine is not configured",
        503,
        "The Ory identity engine is not configured on this deployment.",
        { internal_code: "ORY_NOT_CONFIGURED", severity: "HIGH" },
      );
    }
    return oryCfg;
  }

  private async resolveCasdoorIdentity(userUuid: string): Promise<{
    owner: string;
    name: string;
  }> {
    const row = await getUserService().getIdpIdentityByUuid(userUuid);
    if (!row) {
      throw new NotFoundError("User profile not found", {
        internal_code: "USER_PROFILE_NOT_FOUND",
      });
    }
    const cfg = getAuthConfig();
    const owner = row.idp_org || cfg.idp_organization || "";
    const name = row.idp_username || row.idp_code || "";
    if (!owner || !name) {
      throw new ApiError(
        "/errors/mfa-identity-missing",
        "User IDP identity is incomplete",
        500,
        "The user profile is missing idp_org or idp_username, which are required for MFA management.",
        { internal_code: "MFA_IDENTITY_MISSING", severity: "HIGH" },
      );
    }
    return { owner, name };
  }

  // --- Enrollment ----------------------------------------------------------

  /**
   * Begin TOTP MFA enrollment for the authenticated user.
   * Calls Casdoor's mfa/setup/initiate and stashes the secret + recovery codes
   * in an in-memory enrollment session (5-minute TTL).
   *
   * Returns the secret, QR code URL, and recovery codes for the FE to display.
   * The FE must show the QR code, let the user scan it, then call enrollFinish
   * with the enrollment_token + a TOTP code from the user's authenticator app.
   */
  async enrollBegin(userUuid: string, currentPassword: string): Promise<MfaEnrollBeginResult> {
    await this.requireMfaEnabled();

    // Refuse if the user already has an enabled TOTP factor (v1: one TOTP factor per user)
    const profileUuid = await this.resolveProfileUuid(userUuid);
    const existing = await this.findEnabledFactorsByUserProfileUuid(profileUuid);
    if (existing.length > 0) {
      throw new ApiError(
        "/errors/mfa-already-enrolled",
        "User already has an enrolled MFA factor",
        409,
        "Delete the existing MFA factor before enrolling a new one.",
        { internal_code: "MFA_ALREADY_ENROLLED", severity: "LOW" },
      );
    }

    const oryCfg = await this.requireOryEngine();

    // E4-W3 — factor management is session-bound in kratos and lancelot never
    // retains kratos sessions: every enrollment re-verifies the password and
    // consumes the fresh session transiently (census-closure W3, forced+positive).
    const { owner, name } = await this.resolveCasdoorIdentity(userUuid);
    const session = await reverifyPasswordSession(`${owner}:${name}`, currentPassword, oryCfg);
    if (!session) {
      throw new UnauthorizedError("The current password is incorrect", {
        internal_code: "WRONG_PASSWORD",
      });
    }

    // W3.5-A — TWO parallel settings flows (measured choreography):
    //   · the CODES flow — the lookup secrets regenerate here at begin and
    //     the custody confirm lands here at finish;
    //   · the TOTP flow — the enrollment surface (secret + in-perimeter QR
    //     data-uri) is extracted here and the activation submit lands here.
    // Measured: surfaces are flow-scoped and a state-success submit in one
    // flow leaves the other flow's surface intact — the user scans the QR
    // once and the custody ceremony never invalidates it mid-flight.
    // W3.5-C — substrate-resilient open: MFA-enabled identities need aal2
    // on the settings flow (the re-verification session is aal1). The first
    // flow resolves the winning substrate; everything downstream rides it —
    // second flow, submits, and the parked finish material.
    const codesFlowOpened = await openSettingsFlowResilient(oryCfg, userUuid, session.session_token);
    const substrateToken = codesFlowOpened.session_token;
    const codesFlow = { flow: codesFlowOpened.flow, jar: codesFlowOpened.jar };
    const codesCsrfInitial = csrfOf(flowNodes(codesFlow.flow));
    if (!codesCsrfInitial) {
      throw new ApiError(
        "/errors/mfa-enroll-surface-missing",
        "MFA enrollment surface unavailable",
        502,
        "The identity engine did not emit a csrf token.",
        { internal_code: "MFA_ENROLL_SURFACE_MISSING", severity: "HIGH" },
      );
    }

    // Recovery codes — the lookup secrets regenerate through their own method
    // submit in the codes flow (measured: lookup_secret_codes node, 12 codes).
    const regen = await submitSettingsFlow(oryCfg, substrateToken, codesFlow.jar, codesFlow.flow.id!, {
      method: "lookup_secret",
      csrf_token: codesCsrfInitial,
      lookup_secret_regenerate: true,
    });
    const recoveryCodes = extractLookupSecrets(flowNodes(regen.flow));
    // The csrf can rotate across submits — the finish must echo the freshest.
    const freshCodesCsrf = csrfOf(flowNodes(regen.flow)) ?? codesCsrfInitial;

    const totpFlow = await openSettingsFlow(oryCfg, substrateToken);
    const totpNodes = flowNodes(totpFlow.flow);
    const surface = extractTotpEnrollmentSurface(totpNodes);
    const totpCsrf = csrfOf(totpNodes);
    if (!surface || !totpCsrf) {
      throw new ApiError(
        "/errors/mfa-enroll-surface-missing",
        "MFA enrollment surface unavailable",
        502,
        "The identity engine did not emit a TOTP enrollment surface.",
        { internal_code: "MFA_ENROLL_SURFACE_MISSING", severity: "HIGH" },
      );
    }

    const enrollmentToken = stashEnrollment(userUuid, surface.secret, recoveryCodes, "app", {
      session_token: substrateToken,
      codes_flow_id: codesFlow.flow.id!,
      codes_jar_state: codesFlow.jar.entries(),
      codes_csrf: freshCodesCsrf,
      totp_flow_id: totpFlow.flow.id!,
      totp_jar_state: totpFlow.jar.entries(),
      totp_csrf: totpCsrf,
    });

    return {
      enrollment_token: enrollmentToken,
      secret: surface.secret,
      qr_image_data_uri: surface.qr_data_uri,
      recovery_codes: recoveryCodes,
    };
  }

  /**
   * Complete TOTP MFA enrollment.
   * Validates the user-provided TOTP code against the secret (via Casdoor's
   * mfa/setup/verify), then enables the factor on the Casdoor user (via
   * mfa/setup/enable, which requires a fresh passcode), and finally inserts
   * a row in `user_mfa_factors` to mirror the state in PG.
   *
   * The enrollment_token is consumed (single-use).
   */
  /**
   * W3.5-D — the vault deposit ports bound to this service's dal doors.
   * The write projection is byte-exact with avalon's owning entity; reads
   * are limited to the plaintext-by-design public half.
   */
  private vaultDepositPorts(): VaultDepositPorts {
    return {
      findActiveUserKey: async (userUuid) => {
        const row = await this.svcFor(VaultUserKeyRefEntity).find<VaultUserKeyRefEntity>(
          null,
          {
            filters: [
              Filter.fieldValue(field(VaultUserKeyRefEntity, "user_uuid" as any), "=", userUuid),
              Filter.fieldValue(field(VaultUserKeyRefEntity, "status" as any), "=", "active"),
            ],
            throwIfNotFound: false,
          },
        );
        return row ? { rsa_pubkey: row.rsa_pubkey } : null;
      },
      retireMachineRows: async (userUuid) => {
        const rows = (await this.svcFor(VaultEntryRefEntity).query<VaultEntryRefEntity>(
          null,
          {
            filters: [
              Filter.fieldValue(field(VaultEntryRefEntity, "owner_user_uuid" as any), "=", userUuid),
              Filter.fieldValue(field(VaultEntryRefEntity, "entry_type" as any), "=", "mfa_recovery"),
            ],
          },
        )) as VaultEntryRefEntity[];
        let retired = 0;
        for (const row of rows) {
          // machine lineage only — the rsa1: discriminant is what makes this
          // rotation safe: a copy the user made themselves (sk1:, browser
          // lineage) is never touched by the system.
          if (!String(row.cek_envelope).startsWith("rsa1:")) continue;
          if (row.deleted_at) continue;
          await this.svcFor(VaultEntryRefEntity).delete(row.uuid, BigInt(row.version));
          retired += 1;
        }
        return retired;
      },
      insertEntry: async (row) => {
        await this.svcFor(VaultEntryRefEntity).create({ ...row });
      },
    };
  }

  async enrollFinish(
    userUuid: string,
    enrollmentToken: string,
    passcode: string,
    recoveryEcho: string,
    label?: string,
  ): Promise<MfaEnrollFinishResult> {
    await this.requireMfaEnabled();

    const entry = peekEnrollment(enrollmentToken);
    if (!entry || entry.user_uuid !== userUuid) {
      throw new UnauthorizedError("Invalid or expired enrollment token", {
        internal_code: "MFA_ENROLLMENT_TOKEN_INVALID",
      });
    }

    // W3.5-A — the custody ceremony (same security design as the KMS key
    // custody ceremony: the material never activates before its survival copy
    // provably exists). The invariant the ordering buys BY CONSTRUCTION:
    // if the TOTP factor is active, the recovery codes necessarily exist.
    //
    // COMMIT ORDER (never inverted):
    //   1. custody proof — the user retyped one recovery code: they hold the
    //      material in hand. Wrong echo → NOTHING is active, retry free
    //      (abort-harmless, exactly like the KMS pre-commit phase).
    //   2. custody commit — the lookup_secret_confirm submit makes the engine
    //      PERSIST the codes (measured: without it they never persist and
    //      every recovery code the user saved is dead paper).
    //   3. factor activation — method=totp, the LAST gesture.
    //
    // Residual failure is asymmetric in the safe direction: a TOTP failure
    // after a committed custody leaves confirmed orphan codes — overwritten
    // by the next enrollment — never the inverse unsafe state (active factor
    // with dead recovery codes).
    const echoNorm = recoveryEcho.trim().toLowerCase();
    if (!entry.recovery_codes.some((code) => code.toLowerCase() === echoNorm)) {
      throw new UnauthorizedError("The recovery code does not match — retype one of the codes exactly as shown", {
        internal_code: "MFA_RECOVERY_ECHO_MISMATCH",
      });
    }

    const oryCfg = await this.requireOryEngine();
    if (!entry.lookup_confirmed) {
      const codesJar = makeKratosJar(entry.codes_jar_state);
      const confirm = await submitSettingsFlow(oryCfg, entry.session_token, codesJar, entry.codes_flow_id, {
        method: "lookup_secret",
        csrf_token: entry.codes_csrf,
        lookup_secret_confirm: true,
      });
      // kratos rotates the csrf per submit — follow the freshest render.
      const rotatedAfterConfirm = csrfOf(flowNodes(confirm.flow));
      if (rotatedAfterConfirm) entry.codes_csrf = rotatedAfterConfirm;
      if (confirm.status !== 200) {
        throw new UnauthorizedError("The recovery codes could not be confirmed — retry the enrollment", {
          internal_code: "MFA_RECOVERY_CONFIRM_FAILED",
        });
      }
      // custody committed — tracked so a TOTP retry never blindly re-confirms
      // (measured: the re-confirm answers 400, it is NOT idempotent).
      entry.lookup_confirmed = true;
    }

    // E4-W3 — the finish submit rides the SAME settings flow the secret was
    // issued in: method=totp + the user code. Measured: wrong code → 400 with
    // a node error; correct code → 200 state=success and the factor is LIVE
    // in kratos (no separate enable step exists in the ory world).
    const totpJar = makeKratosJar(entry.totp_jar_state);
    const submit = await submitSettingsFlow(oryCfg, entry.session_token, totpJar, entry.totp_flow_id, {
      method: "totp",
      csrf_token: entry.totp_csrf,
      totp_code: passcode,
    });

    // kratos rotates the csrf per submit (measured) — the parked copy must
    // follow the freshest render or the legitimate retry dies on a stale token.
    const rotated = csrfOf(flowNodes(submit.flow));
    if (rotated) entry.totp_csrf = rotated;

    if (submit.status !== 200 || submit.flow?.state !== "success") {
      throw new UnauthorizedError("Invalid TOTP code", {
        internal_code: "MFA_INVALID_CODE",
      });
    }

    // success — the enrollment session is consumed NOW (never before: a
    // mistyped code must leave the retry path open, spec leg 2 contract).
    dropEnrollment(enrollmentToken);

    // Insert the mirror row in user_mfa_factors — labels/last_used metadata
    // only. W3.5-A mirror death: the TOTP secret is NEVER written to our
    // database — it lives exclusively in the identity engine, which is the
    // verifier of record (the column is nullable since patch
    // 20270111090000 and retired physically in W5).
    const profileUuid = await this.resolveProfileUuid(userUuid);
    const factorUuid = await this.createFactor({
      user_profile_uuid: profileUuid,
      factor_type: "totp",
      casdoor_mfa_type: entry.casdoor_mfa_type,
      totp_secret_encrypted: null,
      label,
      is_enabled: true,
      is_preferred: true,
    });

    // W3.5-C — a successful enrollment is the ONLY clearance of the admin-reset
    // reenroll mandate: the user proved possession of a fresh factor, the
    // enforcement pressure lifts. Conditional write: an unconditional one would
    // churn the profile version on EVERY first enrollment (the flag was never
    // up) — spamming audit rows and invalidating the optimistic-lock views the
    // admin console is holding, for zero semantic gain.
    const userService = getUserService();
    const state = await userService.getSessionStateByUuid(userUuid);
    if (state?.mfa_reenroll_required) {
      await userService.updateProfileInternal(userUuid, { mfa_reenroll_required: false });
    }

    // W3.5-D — vault deposit of the recovery codes. The plaintext is in scope
    // NOW (the in-memory enrollment entry) and never again: this is the only
    // moment the deposit can happen. Zero-knowledge preserved by construction
    // (RSA one-way wrap FOR the user); failure non-fatal (the custody echo
    // already forced the physical copy); users without an activated vault
    // skip silently — UX unchanged.
    await depositRecoveryCodes(this.vaultDepositPorts(), userUuid, entry.recovery_codes);

    return { success: true, factor_uuid: factorUuid };
  }

  // --- List / Delete -------------------------------------------------------

  /**
   * List all MFA factors for the authenticated user.
   * Reads from PG (the mirror), not Casdoor. The PG mirror is the source of
   * truth for labels and last_used_at; Casdoor is the source of truth for the
   * actual TOTP secret (never exposed to the FE after enrollment).
   */
  async listFactors(userUuid: string): Promise<MfaFactorInfo[]> {
    await this.requireMfaEnabled();
    const profileUuid = await this.resolveProfileUuid(userUuid);
    const factors = await this.findFactorsByUserProfileUuid(profileUuid);
    return factors.map((f) => ({
      uuid: f.uuid,
      factor_type: f.factor_type,
      label: f.label ?? null,
      is_enabled: f.is_enabled,
      is_preferred: f.is_preferred,
      last_used_at: f.last_used_at ? f.last_used_at.toISOString() : null,
      created_at: f.created_at.toISOString(),
    }));
  }

  /**
   * Delete an MFA factor.
   * Removes the factor from Casdoor (via delete-mfa) and from PG (user_mfa_factors).
   * If the deleted factor was preferred, no other factor is auto-promoted —
   * the user must explicitly set a new preferred factor if they have more.
   */
  async deleteFactor(userUuid: string, factorUuid: string, currentPassword: string, passcode: string): Promise<{ success: true }> {
    await this.requireMfaEnabled();

    const factor = await this.findFactorByUuid(factorUuid);
    if (!factor) {
      throw new NotFoundError("MFA factor not found", {
        internal_code: "MFA_FACTOR_NOT_FOUND",
      });
    }

    // Verify ownership: the factor must belong to the requesting user
    const profileUuid = await this.resolveProfileUuid(userUuid);
    if (factor.user_profile_uuid !== profileUuid) {
      throw new NotFoundError("MFA factor not found", {
        internal_code: "MFA_FACTOR_NOT_FOUND",
      });
    }

    // E4-W3 — factor removal is factor management: same re-verification
    // doctrine as enrollment (session-bound kratos, never a retained session).
    const oryCfg = await this.requireOryEngine();
    const { owner, name } = await this.resolveCasdoorIdentity(userUuid);
    const session = await reverifyPasswordSession(`${owner}:${name}`, currentPassword, oryCfg);
    if (!session) {
      throw new UnauthorizedError("The current password is incorrect", {
        internal_code: "WRONG_PASSWORD",
      });
    }

    // Measured kratos policy: once a second factor exists, the settings
    // flow REFUSES a password-only (aal1) session — 403 "Session does not
    // fulfill the requested Authenticator Assurance Level". The removal
    // ceremony therefore requires proof of the factor itself: the user
    // types their current TOTP code, or a recovery code when the device is
    // lost (ratifica A — the lookup secret exists exactly for this). The
    // step-up upgrades the fresh aal1 session to aal2 in place — same
    // choreography as the login step-up chain, proven in production.
    const upgraded = await stepUpSessionToAal2(oryCfg, { session_token: session.session_token }, passcode);
    if (!upgraded) {
      throw new UnauthorizedError("Invalid authentication code", {
        internal_code: "MFA_INVALID_CODE",
      });
    }

    // Measured: the settings flow of a totp-enrolled identity carries the
    // totp_unlink submit node; the unlink submit answers 200 state=success
    // and the factor dies in kratos (aal2 inspection confirms empty).
    const { flow, jar } = await openSettingsFlow(oryCfg, session.session_token);
    const nodes = flowNodes(flow);
    const csrf = csrfOf(nodes);
    if (!csrf) {
      throw new ApiError(
        "/errors/mfa-delete-surface-missing",
        "MFA removal surface unavailable",
        502,
        "The identity engine did not emit a csrf token.",
        { internal_code: "MFA_DELETE_SURFACE_MISSING", severity: "HIGH" },
      );
    }

    // W3.5-A — the recovery codes die WITH the factor: confirmed lookup
    // secrets are live credentials (measured: a lookup-only identity elevates
    // to aal2 with them) and an orphaned batch the user cannot see in the
    // factors UI would be a hidden backdoor. Order matters: the invisible
    // surface dies FIRST — if the totp unlink then fails, the visible factor
    // is still there for the retry; the inverse order could leave orphaned
    // codes behind a removed factor.
    let workingCsrf = csrf;
    const lookupNodes = nodes.map((n) => n.attributes?.name).filter((x) => x === "lookup_secret_disable");
    if (lookupNodes.length > 0) {
      const disable = await submitSettingsFlow(oryCfg, session.session_token, jar, flow.id!, {
        method: "lookup_secret",
        csrf_token: workingCsrf,
        lookup_secret_disable: true,
      });
      const rotatedAfterDisable = csrfOf(flowNodes(disable.flow));
      if (rotatedAfterDisable) workingCsrf = rotatedAfterDisable;
      if (disable.status !== 200) {
        throw new ApiError(
          "/errors/mfa-delete-failed",
          "Failed to delete MFA factor",
          502,
          "The identity engine refused the recovery-codes removal.",
          { internal_code: "MFA_DELETE_FAILED", severity: "HIGH" },
        );
      }
    }

    const submit = await submitSettingsFlow(oryCfg, session.session_token, jar, flow.id!, {
      method: "totp",
      csrf_token: workingCsrf,
      totp_unlink: true,
    });
    if (submit.status !== 200 || submit.flow?.state !== "success") {
      throw new ApiError(
        "/errors/mfa-delete-failed",
        "Failed to delete MFA factor",
        502,
        "The identity engine refused the factor removal.",
        { internal_code: "MFA_DELETE_FAILED", severity: "HIGH" },
      );
    }

    await this.deleteFactorByUuid(factorUuid);
    return { success: true };
  }

  // --- has_mfa flag --------------------------------------------------------

  /**
   * Check if a user has any enabled MFA factor.
   * Used by GET /api/v1/auth/me to populate the `has_mfa` flag.
   */
  async hasMfa(userUuid: string): Promise<boolean> {
    if (!isAuthMethodAvailable(getAuthConfig().mfa_policy)) return false;
    const profileUuid = await this.resolveProfileUuid(userUuid);
    const count = await this.countEnabledFactorsByUserProfileUuid(profileUuid);
    return count > 0;
  }

  // --- Login MFA challenge -------------------------------------------------

  /**
   * Mint a login MFA challenge token.
   * Called by AuthSessionService.login() when the user has MFA factors.
   * Stashes the Casdoor tokens keyed by the challenge token's jti.
   *
   * Returns the challenge token + the list of available factors for the FE.
   */
  async mintLoginChallenge(
    userUuid: string,
    idpCode: string,
    idpOrg: string,
    idpUsername: string,
    tokens: { access_token: string; refresh_token?: string; expires_in: number },
  ): Promise<{
    mfa_challenge_token: string;
    available_factors: Array<{ factor_id: string; factor_type: string; label: string | null }>;
  }> {
    await this.requireMfaEnabled();

    const profileUuid = await this.resolveProfileUuid(userUuid);
    const factors = await this.findEnabledFactorsByUserProfileUuid(profileUuid);
    if (factors.length === 0) {
      throw new ApiError(
        "/errors/mfa-no-factors",
        "User has no enabled MFA factors",
        400,
        "Cannot mint MFA challenge: user has no enabled MFA factors.",
        { internal_code: "MFA_NO_FACTORS", severity: "LOW" },
      );
    }

    const secret = await this.getMfaChallengeSecret();
    const ttl = await this.getMfaChallengeTtl();
    const jti = crypto.randomUUID();
    const token = await signMfaChallengeToken(
      {
        jti,
        sub: userUuid,
        idp_code: idpCode,
        idp_org: idpOrg,
        idp_username: idpUsername,
        available_factor_ids: factors.map((f) => f.uuid),
        purpose: "login_challenge",
      },
      secret,
      ttl,
    );

    await stashTokens(jti, tokens);

    return {
      mfa_challenge_token: token,
      available_factors: factors.map((f) => ({
        factor_id: f.uuid,
        factor_type: f.factor_type,
        label: f.label ?? null,
      })),
    };
  }

  /**
   * Refresh a login MFA challenge.
   * Called by POST /api/v1/auth/mfa/challenge/refresh each time the FE mounts
   * the OTP form — the old token may be expired or consumed; the signature is
   * still verified, then the stashed tokens are moved to a fresh jti and a new
   * challenge token is minted. If the stash is gone (consumed or TTL'd), the
   * caller must restart password login.
   */
  async refreshLoginChallenge(challengeToken: string): Promise<{
    mfa_challenge_token: string;
    available_factors: Array<{ factor_id: string; factor_type: string; label: string | null }>;
  }> {
    await this.requireMfaEnabled();

    const secret = await this.getMfaChallengeSecret();
    const payload = await verifyMfaChallengeTokenSignature(challengeToken, secret);

    if (payload.purpose !== "login_challenge") {
      throw new ApiError(
        "/errors/mfa-wrong-purpose",
        "Token is not a login challenge",
        403,
        "The MFA challenge token was not issued for login.",
        { internal_code: "MFA_WRONG_PURPOSE", severity: "MEDIUM" },
      );
    }

    const newJti = crypto.randomUUID();
    if (!(await moveTokens(payload.jti, newJti))) {
      throw new UnauthorizedError("MFA challenge expired or already used", {
        internal_code: "MFA_CHALLENGE_EXPIRED",
      });
    }

    const profileUuid = await this.resolveProfileUuid(payload.sub);
    const factors = await this.findEnabledFactorsByUserProfileUuid(profileUuid);

    const ttl = await this.getMfaChallengeTtl();
    const token = await signMfaChallengeToken(
      {
        jti: newJti,
        sub: payload.sub,
        idp_code: payload.idp_code,
        idp_org: payload.idp_org,
        idp_username: payload.idp_username,
        available_factor_ids: factors.map((f) => f.uuid),
        purpose: "login_challenge",
      },
      secret,
      ttl,
    );

    return {
      mfa_challenge_token: token,
      available_factors: factors.map((f) => ({
        factor_id: f.uuid,
        factor_type: f.factor_type,
        label: f.label ?? null,
      })),
    };
  }

  /**
   * Verify a login MFA challenge.
   * Called by POST /api/v1/auth/mfa/verify.
   * Validates the TOTP code against Casdoor, pops the stashed tokens, and
   * returns them so the router can set auth cookies.
   *
   * Returns the Casdoor tokens + the user identity for building the user object.
   */
  async verifyAtLogin(
    challengeToken: string,
    factorId: string,
    code: string,
    requestCtx?: AuthRequestContext,
  ): Promise<{
    tokens: { access_token: string; refresh_token?: string; expires_in: number };
    user_uuid: string;
    claims: Record<string, unknown>;
  }> {
    await this.requireMfaEnabled();

    const secret = await this.getMfaChallengeSecret();
    const payload: MfaChallengePayload = await verifyMfaChallengeToken(challengeToken, secret);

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

    // Verify the factor exists and is enabled
    const factor = await this.findFactorByUuid(factorId);
    if (!factor || !factor.is_enabled) {
      throw new NotFoundError("MFA factor not found", {
        internal_code: "MFA_FACTOR_NOT_FOUND",
      });
    }

    // Verify the TOTP code locally using the encrypted secret stored in PG.
    // The secret was encrypted at enrollment time with mfa_challenge_signing_secret.
    // We decrypt it, generate the expected TOTP code, and compare.
    // This avoids a Casdoor round-trip and is the standard TOTP MFA approach.
    const signingSecret = await this.getMfaChallengeSecret();
    let totpSecret: string;
    try {
      if (!factor.totp_secret_encrypted) throw new Error("mirror absent — engine-verified factor");
      totpSecret = await decrypt(factor.totp_secret_encrypted, signingSecret);
    } catch {
      throw new ApiError(
        "/errors/mfa-secret-decrypt-failed",
        "Failed to decrypt MFA secret",
        500,
        "The MFA secret could not be decrypted. The signing secret may have changed.",
        { internal_code: "MFA_SECRET_DECRYPT_FAILED", severity: "HIGH" },
      );
    }

    // Allow a ±1 time step window (±30s) to tolerate clock skew between
    // the user's device and the server.
    const expectedCode = generateTotp(totpSecret);
    const prevCode = generateTotp(totpSecret, 30, 6, -1);
    const nextCode = generateTotp(totpSecret, 30, 6, 1);
    if (code !== expectedCode && code !== prevCode && code !== nextCode) {
      throw new UnauthorizedError("Invalid TOTP code", {
        internal_code: "MFA_INVALID_CODE",
      });
    }

    // Pop the stashed tokens (single-use)
    const tokens = await popTokens(payload.jti);
    if (!tokens) {
      throw new UnauthorizedError("MFA challenge expired or already used", {
        internal_code: "MFA_CHALLENGE_EXPIRED",
      });
    }

    // Update last_used_at on the factor.
    // The verify endpoint is PUBLIC (no auth middleware), so there's no session
    // context — wrap in runAsSystem to provide the system actor for audit fields.
    // Pass the current version for optimistic concurrency (auditable entity).
    await runAsSystem(() => this.updateFactor(factor.uuid, {
      last_used_at: DAL_NOW,
      version: factor.version,
    }));

    // Decode the access token to get claims for building the user response
    const claims = decodeJwtPayload(tokens.access_token);

    // Insert MFA verify auth event (best-effort, non-blocking).
    // The user is authenticated at the first factor → we have their UUID.
    await getAuthEventsService().insertEvent({
      event_type: "mfa_verify",
      success: true,
      user_profile_uuid: payload.sub,
      request_ctx: requestCtx,
    });

    return {
      tokens,
      user_uuid: payload.sub,
      claims,
    };
  }

  // ─── Step-up MFA ──────────────────────────────────────────────────────────
  //
  // Step-up MFA protects sensitive operations (delete, change-password, etc.)
  // by requiring a fresh TOTP verification. The flow is:
  //   1. FE calls POST /api/v1/auth/mfa/step-up/initiate with {action, target_resource}
  //      → returns a step-up challenge token + available factors
  //   2. FE calls POST /api/v1/auth/mfa/step-up/verify with {challenge_token, factor_id, code}
  //      → on success, returns a single-use action authorization token
  //   3. FE calls the protected endpoint with the action authorization token
  //      in the X-MFA-Action-Authorization header
  //   4. The step-up middleware validates + consumes the token (single-use)

  /**
   * Initiate a step-up MFA challenge for a specific action + target resource.
   * The user must be authenticated (session-gated, not challenge-token gated).
   */
  async mintStepUpChallenge(
    userUuid: string,
    action: string,
    targetResource: string,
  ): Promise<{
    mfa_challenge_token: string;
    available_factors: Array<{ factor_id: string; factor_type: string; label: string | null }>;
  }> {
    await this.requireMfaEnabled();

    const profileUuid = await this.resolveProfileUuid(userUuid);
    const factors = await this.findEnabledFactorsByUserProfileUuid(profileUuid);
    if (factors.length === 0) {
      throw new ApiError(
        "/errors/mfa-no-factors",
        "No MFA factors enrolled",
        400,
        "The user has no enrolled MFA factors. Enroll a factor before performing step-up actions.",
        { internal_code: "MFA_NO_FACTORS", severity: "MEDIUM" },
      );
    }

    // Resolve the user's idp context (for Casdoor API calls if needed)
    const casdoorIdentity = await this.resolveCasdoorIdentity(userUuid);

    const secret = await this.getMfaChallengeSecret();
    const ttl = await this.getMfaChallengeTtl();
    const jti = crypto.randomUUID();
    const token = await signMfaChallengeToken(
      {
        jti,
        sub: userUuid,
        idp_code: casdoorIdentity.name,
        idp_org: casdoorIdentity.owner,
        idp_username: casdoorIdentity.name,
        available_factor_ids: factors.map((f) => f.uuid),
        purpose: "step_up_challenge",
        action,
        target_resource: targetResource,
      },
      secret,
      ttl,
    );

    return {
      mfa_challenge_token: token,
      available_factors: factors.map((f) => ({
        factor_id: f.uuid,
        factor_type: f.factor_type,
        label: f.label ?? null,
      })),
    };
  }

  /**
   * Verify a step-up MFA challenge and issue a single-use action authorization token.
   * The user must be authenticated (session-gated).
   */
  async verifyStepUp(
    challengeToken: string,
    factorId: string,
    code: string,
  ): Promise<{
    action_authorization_token: string;
    action: string;
    target_resource: string;
  }> {
    await this.requireMfaEnabled();

    const secret = await this.getMfaChallengeSecret();
    const payload: MfaChallengePayload = await verifyMfaChallengeToken(challengeToken, secret);

    if (payload.purpose !== "step_up_challenge") {
      throw new UnauthorizedError("Invalid MFA challenge token purpose", {
        internal_code: "MFA_CHALLENGE_WRONG_PURPOSE",
      });
    }
    if (!payload.action || !payload.target_resource) {
      throw new UnauthorizedError("MFA challenge token missing action/target", {
        internal_code: "MFA_CHALLENGE_MALFORMED",
      });
    }
    if (!payload.available_factor_ids.includes(factorId)) {
      throw new UnauthorizedError("Factor not allowed for this challenge", {
        internal_code: "MFA_FACTOR_NOT_ALLOWED",
      });
    }

    // Load the factor and verify the TOTP code locally
    const factor = await this.findFactorByUuid(factorId);
    if (!factor || !factor.is_enabled) {
      throw new UnauthorizedError("MFA factor not found", {
        internal_code: "MFA_FACTOR_NOT_FOUND",
      });
    }
    // Verify the factor belongs to the user (by matching profile ID)
    const profileUuid = await this.resolveProfileUuid(payload.sub);
    if (factor.user_profile_uuid !== profileUuid) {
      throw new UnauthorizedError("MFA factor does not belong to the user", {
        internal_code: "MFA_FACTOR_NOT_OWNED",
      });
    }

    // W3.5-A — the verification is kratos-native: the engine verifies the
    // proof inside the user's own session (aal2 elevation with refresh, fresh
    // proof demanded every time — measured). The code shape drives the method:
    // 6 digits → authenticator TOTP, anything else → recovery code (lookup
    // secret — impossible in the mirrored-secret machine this replaces, and
    // therefore the non-vacuous proof of the re-point). Wrong proof → the
    // engine refuses, retry free; single-use enforcement of recovery codes
    // is native in the engine.
    const stashed = await loadKratosSession(payload.sub);
    if (!stashed || (!stashed.session_token && !stashed.jar_state)) {
      throw new UnauthorizedError("Step-up session unavailable — please sign in again", {
        internal_code: "MFA_STEPUP_SESSION_MISSING",
      });
    }
    const oryCfg = await this.requireOryEngine();
    const elevated = await stepUpSessionToAal2(
      oryCfg,
      { session_token: stashed.session_token, jar_state: stashed.jar_state },
      code,
    );
    if (!elevated) {
      throw new UnauthorizedError("Invalid authentication code", {
        internal_code: "MFA_INVALID_CODE",
      });
    }


    // Update last_used_at (pass version for optimistic concurrency — auditable entity)
    await runAsSystem(() => this.updateFactor(factor.uuid, {
      last_used_at: DAL_NOW,
      version: factor.version,
    }));

    // Issue a single-use action authorization token (JWT, short TTL)
    const actionJti = crypto.randomUUID();
    const actionTtl = 300; // 5 minutes — the action must be performed quickly
    const actionToken = await new SignJWT({
      action: payload.action,
      target_resource: payload.target_resource,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("primebrick-be")
      .setSubject(payload.sub)
      .setJti(actionJti)
      .setIssuedAt()
      .setExpirationTime(`${actionTtl}s`)
      .sign(new Uint8Array(Buffer.from(secret, "hex")));

    // Store the action authorization in the DB (for single-use enforcement + audit)
    const tokenHash = sha256Hex(actionToken);
    const expiresAt = new Date(Date.now() + actionTtl * 1000);

    await runAsSystem(() =>
      this.createActionAuthorization({
        jti: actionJti,
        user_profile_uuid: profileUuid,
        action: payload.action!,
        target_resource: payload.target_resource!,
        token_hash: tokenHash,
        expires_at: expiresAt,
      }),
    );

    return {
      action_authorization_token: actionToken,
      action: payload.action,
      target_resource: payload.target_resource,
    };
  }

  /**
   * Consume an action authorization token (called by the step-up middleware).
   * Validates the token, checks it's not expired, checks it's not already used,
   * and marks it as used (single-use enforcement).
   * Returns the user_uuid if valid, throws if invalid.
   */
  async consumeActionAuthorization(
    token: string,
    expectedAction: string,
    expectedTargetResource: string,
  ): Promise<{ user_uuid: string }> {
    await this.requireMfaEnabled();

    const secret = await this.getMfaChallengeSecret();
    let payload: JWTPayload;
    try {
      const result = await jwtVerify(token, new Uint8Array(Buffer.from(secret, "hex")), {
        algorithms: ["HS256"],
      });
      payload = result.payload;
    } catch {
      throw new UnauthorizedError("Invalid action authorization token", {
        internal_code: "MFA_ACTION_TOKEN_INVALID",
      });
    }

    if (payload.action !== expectedAction || payload.target_resource !== expectedTargetResource) {
      throw new UnauthorizedError("Action authorization token does not match the requested action", {
        internal_code: "MFA_ACTION_TOKEN_MISMATCH",
      });
    }

    // Check the DB for single-use enforcement
    const record = await this.findActionAuthorizationByJti(payload.jti!);
    if (!record) {
      throw new UnauthorizedError("Action authorization token not found", {
        internal_code: "MFA_ACTION_TOKEN_NOT_FOUND",
      });
    }
    if (record.used_at) {
      throw new UnauthorizedError("Action authorization token already used", {
        internal_code: "MFA_ACTION_TOKEN_ALREADY_USED",
      });
    }
    if (record.expires_at < new Date()) {
      throw new UnauthorizedError("Action authorization token expired", {
        internal_code: "MFA_ACTION_TOKEN_EXPIRED",
      });
    }

    // Verify the token hash matches (defense in depth — prevents token forgery)
    const tokenHash = sha256Hex(token);
    if (tokenHash !== record.token_hash) {
      throw new UnauthorizedError("Action authorization token hash mismatch", {
        internal_code: "MFA_ACTION_TOKEN_HASH_MISMATCH",
      });
    }

    // Mark as used (single-use enforcement)
    await runAsSystem(() => this.markActionAuthorizationUsed(payload.jti!));

    return { user_uuid: payload.sub! };
  }
}

// --- JWT payload decoder (duplicated from auth-session.service.ts) --------
//
// This is a trivial base64 decode — not exported from auth-session.service.ts
// because it's a private method there. Duplicating it here keeps the MFA
// service self-contained and avoids changing the AuthSessionService signature
// (scope-locking rule).

function decodeJwtPayload(token: string): Record<string, unknown> {
  const parts = token.split(".");
  const encodedPayload = parts[1];
  const rawPayload = Buffer.from(encodedPayload, "base64").toString("utf-8");
  return extJsonParse(rawPayload);
}
