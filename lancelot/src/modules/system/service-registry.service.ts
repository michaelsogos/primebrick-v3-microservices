/**
 * ServiceRegistryService — domain service for `system.service_registry`.
 *
 * The ONLY place service-registry rows are read/written. Every caller —
 * HTTP controllers, NATS subscribers, bootstrap, other services — goes
 * through this class; nobody constructs a Repository for these tables.
 * Data access is the governed `svc` pipeline (DomainService inheritance);
 * composite lookups (code+base_url) and versioned updates live here as
 * domain rules, not in per-caller wrappers. Writes self-attribute via
 * `runAs("system", …)` — the registry is platform bookkeeping, never
 * ambient-user data.
 */

import { Project, field, Filter, type DalNow } from "@primebrick/dal-pg";
import { extJsonStringify, type LicensingSummary } from "@primebrick/sdk";

import { DomainService } from "../../db/domain-service.js";
import { ServiceRegistryEntity } from "./service_registry_entity.js";

export interface ServiceRegistryEntry {
  code: string;
  base_url: string;
  /** Physical replica identity (arch-dynamic-port-fabric S1) — container
   *  hostname in docker, host+boot-suffix on bare metal; null only for
   *  pre-doctrine mixed-version rows. The pin discovery handle. */
  instance_id?: string | null;
  /** Root level the module belongs to — `/{part_of}/{code}` route prefix. */
  part_of: string;
  endpoints: Record<string, unknown>;
  name?: string;
  description?: string;
  author?: string;
  github_repo_url?: string;
  service_version?: string;
  pkg_name?: string;
  capabilities?: string[];
  schemas?: string[];
  /** Licensing self-declaration summary (sdk `LicensingSummary` shape,
   *  snake_case) refreshed at every service.register; null when the
   *  artifact carries no readable licensing manifest. */
  licensing?: LicensingSummary | null;
  is_behind_scaler: boolean;
  status: string;
  last_health_check_at?: Date;

  created_at?: Date;
  is_enabled: boolean;
  icon?: string;
  icon_type: string;
  is_reserved: boolean;
  /** Declared default module of its root level — at most one per part_of. */
  is_default: boolean;
  /** i18n key for the module's display name, resolved in its own namespace. */
  label_key?: string;
  uuid?: string;
  version?: bigint;
  deleted_at?: Date | null;
}

/**
 * Bounded retry on optimistic-concurrency conflicts (ERR01) — arch-dynamic-
 * port-fabric R.51. Post-R.48 every brick fires `service.register` AND
 * `service.heartbeat` in the same 30s tick, so both frames arrive nearly
 * simultaneously and the two read-then-write sequences race on the same row:
 * the loser fails with ERR01 (~2% of production attempts, self-healing at the
 * next tick but pure log noise). Retrying with a fresh re-read is the
 * canonical optimistic-concurrency pattern and the only fix that is correct
 * cross-process: lancelot may run replicas behind the `primebrick-api` queue
 * group, where in-process serialization cannot coordinate. The writes are
 * convergent projections (overlapping fields carry same-brick-same-moment
 * values), so the outcome is order-independent. Immediate retry is correct
 * because ERR01 means the conflicting winner has already COMMITTED — the
 * fresh re-read observes the final version of that conflict. Bounded: on the
 * last attempt the error propagates — a persistent conflict is a real anomaly
 * and must stay visible, never swallowed. ERR03 (row vanished) is never
 * retried: re-writing a deleted row is pointless by construction.
 */
const VERSION_CONFLICT_MAX_ATTEMPTS = 5;

async function withVersionConflictRetry<T>(op: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await op();
    } catch (err) {
      if ((err as { code?: string })?.code !== "ERR01" || attempt >= VERSION_CONFLICT_MAX_ATTEMPTS) {
        throw err;
      }
    }
  }
}

/** Write-side shape: `last_health_check_at` also accepts the `DAL_NOW`
 *  sentinel (DB-clock stamp) — read rows always carry a real `Date`. */
export type ServiceRegistryEntryWrite = Omit<ServiceRegistryEntry, "last_health_check_at"> & {
  last_health_check_at?: Date | DalNow;
};

const FULL_PROJECTION = [
  Project.field(field(ServiceRegistryEntity, "code" as any)),
  Project.field(field(ServiceRegistryEntity, "base_url" as any)),
  Project.field(field(ServiceRegistryEntity, "instance_id" as any)),
  Project.field(field(ServiceRegistryEntity, "part_of" as any)),
  Project.field(field(ServiceRegistryEntity, "endpoints" as any)),
  Project.field(field(ServiceRegistryEntity, "name" as any)),
  Project.field(field(ServiceRegistryEntity, "description" as any)),
  Project.field(field(ServiceRegistryEntity, "author" as any)),
  Project.field(field(ServiceRegistryEntity, "github_repo_url" as any)),
  Project.field(field(ServiceRegistryEntity, "service_version" as any)),
  Project.field(field(ServiceRegistryEntity, "pkg_name" as any)),
  Project.field(field(ServiceRegistryEntity, "capabilities" as any)),
  Project.field(field(ServiceRegistryEntity, "licensing" as any)),
  Project.field(field(ServiceRegistryEntity, "schemas" as any)),
  Project.field(field(ServiceRegistryEntity, "is_behind_scaler" as any)),
  Project.field(field(ServiceRegistryEntity, "status" as any)),
  Project.field(field(ServiceRegistryEntity, "last_health_check_at" as any)),
  Project.field(field(ServiceRegistryEntity, "created_at" as any)),
  Project.field(field(ServiceRegistryEntity, "is_enabled" as any)),
  Project.field(field(ServiceRegistryEntity, "icon" as any)),
  Project.field(field(ServiceRegistryEntity, "icon_type" as any)),
  Project.field(field(ServiceRegistryEntity, "is_reserved" as any)),
  Project.field(field(ServiceRegistryEntity, "is_default" as any)),
  Project.field(field(ServiceRegistryEntity, "label_key" as any)),
  Project.field(field(ServiceRegistryEntity, "uuid" as any)),
  Project.field(field(ServiceRegistryEntity, "version" as any)),
  Project.field(field(ServiceRegistryEntity, "deleted_at" as any)),
];

export class ServiceRegistryService extends DomainService<ServiceRegistryEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: ServiceRegistryEntity,
      list: {
        searchableKeys: ["code", "name", "base_url"],
        filterableKeys: new Set([
          "code",
          "base_url",
          "instance_id",
          "part_of",
          "status",
          "is_enabled",
          "is_default",
          "is_reserved",
        ]),
      },
    });
  }

  async findByCode(code: string): Promise<ServiceRegistryEntry | null> {
    return this.svc.find<ServiceRegistryEntry>(
      FULL_PROJECTION,
      {
        filters: [Filter.fieldValue(field(ServiceRegistryEntity, "code" as any), "=", code)],
        throwIfNotFound: false,
      },
    );
  }

  async findAllByCode(code: string, deletedRecords: "EXCLUDED" | "ONLY" | "INCLUDED" = "EXCLUDED"): Promise<ServiceRegistryEntry[]> {
    const rows = await this.svc.query<ServiceRegistryEntry>(
      FULL_PROJECTION,
      {
        filters: [Filter.fieldValue(field(ServiceRegistryEntity, "code" as any), "=", code)],
        deletedRecords,
      },
    );
    return rows as ServiceRegistryEntry[];
  }

  async findByCodeAndBaseUrl(code: string, baseUrl: string): Promise<ServiceRegistryEntry | null> {
    return this.svc.find<ServiceRegistryEntry>(
      FULL_PROJECTION,
      {
        filters: [
          Filter.fieldValue(field(ServiceRegistryEntity, "code" as any), "=", code),
          Filter.fieldValue(field(ServiceRegistryEntity, "base_url" as any), "=", baseUrl),
        ],
        throwIfNotFound: false,
      },
    );
  }

  async findByUuid(uuid: string): Promise<ServiceRegistryEntry | null> {
    return this.svc.find<ServiceRegistryEntry>(
      FULL_PROJECTION,
      {
        filters: [Filter.fieldValue(field(ServiceRegistryEntity, "uuid" as any), "=", uuid)],
        throwIfNotFound: false,
      },
    );
  }

  async findAll(): Promise<ServiceRegistryEntry[]> {
    const rows = await this.svc.query<ServiceRegistryEntry>(
      FULL_PROJECTION,
    );
    return rows as ServiceRegistryEntry[];
  }

  /** Enabled rows only — domain query for boot/inventory projections that
   *  must not scan disabled services. */
  async findEnabled(): Promise<ServiceRegistryEntry[]> {
    const rows = await this.svc.query<ServiceRegistryEntry>(
      FULL_PROJECTION,
      {
        filters: [Filter.fieldValue(field(ServiceRegistryEntity, "is_enabled" as any), "=", true)],
      },
    );
    return rows as ServiceRegistryEntry[];
  }

  async insert(row: Partial<ServiceRegistryEntryWrite>): Promise<void> {
    await this.runAs("system", () => this.svc.create(row as Record<string, unknown>));
  }

  /**
   * Self-enroll the BE's own platform row (`code='api'`). The BE never
   * sends `service.register` — it IS the gateway — so every `system:api`
   * audit writer would otherwise resolve to nothing: no registry name,
   * no lazy ref, a raw `system:api` token in every audited cell. Mirrors
   * `enrollRegistryRow` for client_shield: idempotent upsert that
   * re-asserts the row each boot and self-corrects drift (including a
   * soft-deleted row — the platform identity can never stay tombstoned).
   */
  async enrollApiGatewayRow(
    identity: { name: string; version?: string },
    endpoints?: Record<string, unknown>,
  ): Promise<"enrolled" | "updated" | "ok"> {
    const wanted: Partial<ServiceRegistryEntryWrite> = {
      code: "api",
      // No base_url — the BE is the host process serving this registry;
      // proxied modules carry one, platform rows (`settings`) stay empty.
      base_url: "",
      part_of: "system",
      endpoints: endpoints ?? {},
      name: "API Gateway",
      status: "active",
      is_enabled: true,
      icon: "network",
      icon_type: "icon",
      is_reserved: true,
      is_default: false,
      label_key: "system.api.title",
      pkg_name: identity.name,
      service_version: identity.version,
      is_behind_scaler: false,
    };
    const existing = await this.findByCode("api");
    if (!existing) {
      const deleted = await this.findDeletedByCode("api");
      if (deleted?.uuid) {
        await this.restoreByUuid(deleted.uuid, deleted.version);
        await this.updateByCode("api", wanted);
        return "updated";
      }
      await this.insert(wanted);
      return "enrolled";
    }
    const drift =
      existing.name !== wanted.name ||
      existing.label_key !== wanted.label_key ||
      existing.is_reserved !== wanted.is_reserved ||
      existing.status !== wanted.status ||
      existing.service_version !== wanted.service_version ||
      existing.part_of !== wanted.part_of ||
      existing.is_enabled !== wanted.is_enabled ||
      // Self-declared endpoints (events.emits / entities census) re-assert
      // on every boot — drift in the declaration IS drift to correct.
      extJsonStringify(existing.endpoints ?? {}) !== extJsonStringify(wanted.endpoints ?? {});
    if (drift) {
      await this.updateByCode("api", wanted);
      return "updated";
    }
    return "ok";
  }

  async updateByCode(code: string, row: Partial<ServiceRegistryEntryWrite>): Promise<void> {
    await withVersionConflictRetry(async () => {
      const existing = await this.findByCode(code);
      if (!existing || !existing.uuid) return;
      // `code` is not a @Unique/@Key column — the governed write selector
      // is the uuid PK (same pattern as updateByCodeAndBaseUrl). `code` is
      // pinned AFTER the row spread — identity is path-derived and can
      // never be overridden by payload content (defense in depth).
      const uuid = existing.uuid;
      const version = existing.version as bigint;
      await this.runAs("system", () =>
        this.svc.update(uuid, { ...row, code, version } as Record<string, unknown> & { version: bigint }),
      );
    });
  }

  async updateByCodeAndBaseUrl(code: string, baseUrl: string, row: Partial<ServiceRegistryEntryWrite>): Promise<void> {
    await withVersionConflictRetry(async () => {
      // The governed write selects by uuid PK. Find the row first to get
      // its UUID, then update by UUID — composite key lookup without raw SQL.
      const existing = await this.findByCodeAndBaseUrl(code, baseUrl);
      if (!existing || !existing.uuid) {
        throw new Error(`Service registry row not found for code=${code}, base_url=${baseUrl}`);
      }
      const uuid = existing.uuid;
      const version = existing.version as bigint;
      await this.runAs("system", () =>
        this.svc.update(uuid, { ...row, version } as Record<string, unknown> & { version: bigint }),
      );
    });
  }

  /** Soft-deleted row lookup — for the register-restore path. */
  async findDeletedByCodeAndBaseUrl(code: string, baseUrl: string): Promise<ServiceRegistryEntry | null> {
    return this.svc.find<ServiceRegistryEntry>(
      FULL_PROJECTION,
      {
        filters: [
          Filter.fieldValue(field(ServiceRegistryEntity, "code" as any), "=", code),
          Filter.fieldValue(field(ServiceRegistryEntity, "base_url" as any), "=", baseUrl),
        ],
        deletedRecords: "ONLY",
        throwIfNotFound: false,
      },
    );
  }

  /** Soft-deleted row lookup by code — for the scaler register-restore path. */
  async findDeletedByCode(code: string): Promise<ServiceRegistryEntry | null> {
    return this.svc.find<ServiceRegistryEntry>(
      FULL_PROJECTION,
      {
        filters: [Filter.fieldValue(field(ServiceRegistryEntity, "code" as any), "=", code)],
        deletedRecords: "ONLY",
        throwIfNotFound: false,
      },
    );
  }

  /** Restore a soft-deleted registry row (unregister → re-register). */
  async restoreByUuid(uuid: string, version?: bigint): Promise<void> {
    await this.runAs("system", () => this.svc.restore(uuid, version as bigint));
  }

  /**
   * Soft-delete — the arch default for removal: the row becomes a tombstone,
   * every finder auto-excludes it (module switcher, NATS routing gate,
   * schema-ownership checks) and a later re-registration restores it.
   * `hardDelete*` survives for admin purge only.
   */
  async deleteByCodeAndBaseUrl(code: string, baseUrl: string): Promise<void> {
    const existing = await this.findByCodeAndBaseUrl(code, baseUrl);
    if (!existing || !existing.uuid) return;
    const uuid = existing.uuid;
    const version = existing.version as bigint;
    await this.runAs("system", () => this.svc.delete(uuid, version));
  }

  /** Soft-delete every row for a code (admin remove — tombstone, not purge). */
  async deleteByCode(code: string): Promise<void> {
    const existing = await this.findByCode(code);
    if (!existing || !existing.uuid) return;
    const uuid = existing.uuid;
    const version = existing.version as bigint;
    await this.runAs("system", () => this.svc.delete(uuid, version));
  }

  /** Soft-delete one registry instance by uuid. */
  async deleteByUuid(uuid: string): Promise<void> {
    const existing = await this.findByUuid(uuid);
    if (!existing || !existing.uuid) return;
    const rowUuid = existing.uuid;
    const version = existing.version as bigint;
    await this.runAs("system", () => this.svc.delete(rowUuid, version));
  }

  async hardDeleteByUuid(uuid: string): Promise<void> {
    const existing = await this.findByUuid(uuid);
    if (!existing || !existing.uuid) return;
    const rowUuid = existing.uuid;
    const version = existing.version as bigint;
    await this.runAs("system", () => this.svc.purge(rowUuid, version));
  }

  async hardDeleteByCode(code: string): Promise<void> {
    const existing = await this.findByCode(code);
    if (!existing || !existing.uuid) return;
    const uuid = existing.uuid;
    const version = existing.version as bigint;
    await this.runAs("system", () => this.svc.purge(uuid, version));
  }

  async toggleEnabled(code: string, isEnabled: boolean): Promise<void> {
    const existing = await this.findByCode(code);
    if (!existing || !existing.uuid) return;
    const uuid = existing.uuid;
    const version = existing.version as bigint;
    await this.runAs("system", () =>
      this.svc.update(uuid, { is_enabled: isEnabled, version } as Record<string, unknown> & { version: bigint }),
    );
  }

  /**
   * The enabled module currently holding `is_default` for a root level —
   * at most one per `part_of` by the keep-winner / demote-other rules.
   * `excludeCode` lets a claimant ignore its own row on re-registration.
   */
  async findDefaultHolder(partOf: string, excludeCode?: string): Promise<ServiceRegistryEntry | null> {
    const filters = [
      Filter.fieldValue(field(ServiceRegistryEntity, "part_of" as any), "=", partOf),
      Filter.fieldValue(field(ServiceRegistryEntity, "is_default" as any), "=", true),
      Filter.fieldValue(field(ServiceRegistryEntity, "is_enabled" as any), "=", true),
    ];
    if (excludeCode) {
      filters.push(Filter.fieldValue(field(ServiceRegistryEntity, "code" as any), "!=", excludeCode));
    }
    const rows = await this.svc.query<ServiceRegistryEntry>(
      FULL_PROJECTION,
      { filters },
    ) as ServiceRegistryEntry[];
    return rows[0] ?? null;
  }

  /** Demote every OTHER `is_default` holder under `partOf` — admin flip wins. */
  private async demoteOtherDefaults(partOf: string, winnerCode: string): Promise<void> {
    const holders = await this.svc.query<ServiceRegistryEntry>(
      FULL_PROJECTION,
      {
        filters: [
          Filter.fieldValue(field(ServiceRegistryEntity, "part_of" as any), "=", partOf),
          Filter.fieldValue(field(ServiceRegistryEntity, "is_default" as any), "=", true),
          Filter.fieldValue(field(ServiceRegistryEntity, "code" as any), "!=", winnerCode),
        ],
      },
    ) as ServiceRegistryEntry[];
    for (const h of holders) {
      if (!h.uuid) continue;
      const uuid = h.uuid;
      const version = h.version as bigint;
      await this.runAs("system", () =>
        this.svc.update(uuid, { is_default: false, version } as Record<string, unknown> & { version: bigint }),
      );
    }
  }

  async updateByCodeAdmin(code: string, row: Partial<ServiceRegistryEntryWrite>): Promise<void> {
    const existing = await this.findByCode(code);
    if (!existing || !existing.uuid) return;
    const uuid = existing.uuid;
    const version = existing.version as bigint;
    // `code` LAST — admin rows never carry identity; even if one slips
    // through validation it cannot rename the service.
    await this.runAs("system", () =>
      this.svc.update(uuid, { ...row, code, version } as Record<string, unknown> & { version: bigint }),
    );
    if (row.is_default === true) {
      await this.demoteOtherDefaults(existing.part_of, code);
    }
  }
}
