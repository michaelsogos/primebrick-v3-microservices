/**
 * BE-specific port implementations for the SDK auth module.
 *
 * These ports are BE-ONLY. Microservices do NOT implement UserResolverPort
 * or RoleMappingPort — they use GATEWAY-RESOLVED mode where the BE already
 * resolved the user and forwards the full AuthUser in headers.
 *
 * - DomainAuthConfigPort: loads auth config from `config_entries` table
 * - DomainUserResolverPort: resolves IDP sub to internal UUID via `user_profiles` (JIT provisioning)
 * - DomainRoleMappingPort: loads role-to-permission mappings from `role_mappings` table
 * - DomainApiKeyPort: looks up machine webhook keys by hash from `machine_profiles`
 */

import {
  type AuthConfig,
  type AuthConfigPort,
  type UserResolverPort,
  type RoleMappingPort,
  type RoleMappingEntry,
  type ApiKeyPort,
  type ApiKeyRecord,
  type ResolveInput,
  AuthMode,
  logger,
  peekVaultSecrets,
} from "@primebrick/sdk";
import { getConfigEntriesService } from "./services/config-entries.service.js";
// `getUserService` is imported dynamically inside `resolveInternalUuid` —
// a static edge would close the cycle user.service → config.ts → sdk-auth-ports.
// `getRoleService` is imported dynamically inside `loadAllMappings` —
// a static edge would close the cycle role.service → casdoor.service → config.ts.
import { getCachePort } from "../../cache/cache-port-holder.js";
import { field, Filter, Project } from "@primebrick/dal-pg";
import { DomainService } from "../../db/domain-service.js";
import { MachineProfileEntity } from "./machine_profile_entity.js";

// ─── Cache keys + TTLs (BE custom logic — not entity-level @Cached) ──────────

const ROLE_MAPPINGS_CACHE_KEY = "be:role_mappings:all";
const ROLE_MAPPINGS_TTL_MS = 5 * 60 * 1000; // 5 min



// ─── AuthConfigPort ───────────────────────────────────────────────────────────

export class DomainAuthConfigPort implements AuthConfigPort {
  async load(): Promise<AuthConfig> {
    const db = await getConfigEntriesService().loadAuthConfigOnly();
    // vault-first (arch-vault-kms V2): post-migration the config rows are
    // dead — secrets resolve from vault custody. The db fallback serves only
    // the pre-migration transition window inside the migration boot itself.
    const vault = peekVaultSecrets();
    return {
      mode: db.auth_mode as AuthMode,
      roles_path: db.auth_roles_path!,
      oidc: {
        issuer_url: db.oidc_issuer_url,
        client_id: db.oidc_client_id,
        client_secret: vault?.get("oidc_client_secret") ?? db.oidc_client_secret,
        audience: db.oidc_audience,
        idp_type: db.idp_type,
      },
      gateway: {
        secret: vault?.get("service_client_shield_secret") ?? db.service_client_shield_secret,
        secret_header_name: db.service_client_shield_secret_header,
        public_secret: vault?.get("gateway_public_secret") ?? db.gateway_public_secret,
        public_secret_header_name: db.gateway_public_secret_header,
        headers: {
          user_id: db.gateway_header_user_id,
          email: db.gateway_header_email,
          name: db.gateway_header_name,
          roles: db.gateway_header_roles,
          idp_code: db.gateway_header_idp_code,
          idp_org: db.gateway_header_idp_org,
          idp_username: db.gateway_header_idp_username,
        },
      },
      idp_endpoint: db.idp_endpoint,
      idp_organization: db.idp_organization,
      enable_email_verification_check: db.enable_email_verification_check,
      passkey_policy: db.passkey_policy as import("@primebrick/sdk").AuthMethodPolicy,
      mfa_policy: db.mfa_policy as import("@primebrick/sdk").AuthMethodPolicy,
      redis_url: db.redis_url,
    };
  }
}

// ─── UserResolverPort ─────────────────────────────────────────────────────────

export class DomainUserResolverPort implements UserResolverPort {
  async resolveInternalUuid(input: ResolveInput): Promise<string> {
    const { getUserService } = await import("./services/user.service.js");
    return getUserService().resolveInternalUuid(input);
  }

  /**
   * `ui_locale` preference → `AuthUser.locale` → `x-user-locale` downstream.
   * The entity-level `@Cached` repo keeps this one-row read off the hot path.
   */
  async resolveUserLocale(internalUuid: string): Promise<string | null> {
    const { UserPreferencesService } = await import("./services/user-preferences.service.js");
    const row = await new UserPreferencesService().findByKey(internalUuid, "ui_locale");
    return typeof row?.value === "string" ? row.value : null;
  }
}

// ─── RoleMappingPort ──────────────────────────────────────────────────────────

export class DomainRoleMappingPort implements RoleMappingPort {
  async loadAllMappings(): Promise<Map<string, RoleMappingEntry>> {
    const port = getCachePort();
    if (port) {
      try {
        const cached = await port.get<{ role: string; entry: RoleMappingEntry }[]>(
          ROLE_MAPPINGS_CACHE_KEY,
        );
        if (cached) {
          return new Map(cached.map(({ role, entry }) => [role, entry]));
        }
      } catch (e) {
        logger.warn(`role_mappings get failed: ${e}`, { tags: ["auth"] });
      }
    }
    // Cache miss or disabled — load from DB via the owning worker service.
    const { getRoleService } = await import("./services/role.service.js");
    const raw = await getRoleService().loadAllMappings();
    if (port) {
      try {
        const serialized = [...raw.entries()].map(([role, entry]) => ({ role, entry }));
        await port.set(ROLE_MAPPINGS_CACHE_KEY, serialized, ROLE_MAPPINGS_TTL_MS);
      } catch (e) {
        logger.warn(`role_mappings set failed: ${e}`, { tags: ["auth"] });
      }
    }
    return raw;
  }

  async getRoleMapping(role: string): Promise<RoleMappingEntry | null> {
    const all = await this.loadAllMappings();
    return all.get(role) ?? null;
  }
}

// ─── ApiKeyPort ───────────────────────────────────────────────────────────────

/**
 * DB resolver for `machine_profiles` webhook credentials — BE owns
 * `public.machine_profiles`, so this is the only implementation allowed to
 * read the table. Caching is NOT inside this
 * class: callers compose `new CachingApiKeyPort(new DomainApiKeyPort(), cache)`
 * from the SDK (single cached implementation, platform-shared key).
 */
export class DomainApiKeyPort
  extends DomainService<MachineProfileEntity & Record<string, unknown>>
  implements ApiKeyPort
{
  constructor() {
    super({
      entity: MachineProfileEntity as never,
      list: {
        searchableKeys: ["name"],
        filterableKeys: new Set(["name", "static_key_hash"]),
      },
    });
  }

  async findByHash(hash: string): Promise<ApiKeyRecord | null> {
    const row = await this.svc.find<{
      uuid: string;
      name: string;
      permissions: string[] | null;
      is_system: boolean | null;
      is_active: boolean | null;
      expires_at: Date | null;
    }>(
      [
        Project.field(field(MachineProfileEntity, "uuid")),
        Project.field(field(MachineProfileEntity, "name")),
        Project.field(field(MachineProfileEntity, "permissions")),
        Project.field(field(MachineProfileEntity, "is_system")),
        Project.field(field(MachineProfileEntity, "is_active")),
        Project.field(field(MachineProfileEntity, "expires_at")),
      ],
      {
        filters: [Filter.fieldValue(field(MachineProfileEntity, "static_key_hash"), "=", hash)],
        throwIfNotFound: false,
      },
    );
    if (!row) return null;
    const record: ApiKeyRecord = {
      uuid: row.uuid,
      name: row.name,
      permissions: row.permissions || [],
      is_system: row.is_system || false,
      is_active: row.is_active !== false,
      expires_at: row.expires_at ? new Date(row.expires_at) : null,
    };
    return record;
  }
}
