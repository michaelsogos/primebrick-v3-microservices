
import type { UUID } from "@primebrick/dal-pg";
import type { LicensingSummary } from "@primebrick/sdk";
import {
  Column,
  Entity,
  PublicEntity,
  Key,
  Unique,
  UniqueIndex,
  EntityBase,
  Auditable,
  Deletable,
} from "@primebrick/dal-pg";

/**
 * ServiceRegistryEntity — `public.service_registry`.
 *
 * Deletable: `service.unregister` / admin delete soft-delete the row —
 * a removed service follows the default arch rule (query system
 * auto-excludes `deleted_at` rows: module switcher, NATS routing gate and
 * schema-ownership checks all stop seeing it). `hardDelete*` remains for
 * admin purge. `is_enabled`/`status` are operational axes (admin toggle /
 * liveness) and are intentionally NOT conflated with deletion.
 */
@PublicEntity("service_registry")
@UniqueIndex({ name: "service_registry_code_uq_scaler", where: "is_behind_scaler = true" })
@UniqueIndex({ name: "service_registry_code_base_url_uq", where: "is_behind_scaler = false" })
export class ServiceRegistryEntity
  extends Deletable(Auditable(EntityBase)) {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  /**
   * Unique-per-partition: `code` alone is unique among scaler-fronted rows
   * (`is_behind_scaler = true` — the scaler owns one public code per service),
   * while the pair (`code`, `base_url`) is unique among direct rows
   * (`is_behind_scaler = false` — same code may run N direct instances on
   * distinct base_urls). `aliveOnly` (default on Deletable) scopes both to
   * live rows — tombstones never block re-registration.
   */
  @Unique("service_registry_code_uq_scaler", 0)
  @Unique("service_registry_code_base_url_uq", 0)
  @Column({ length: 100, nullable: false })
  code: string;

  @Unique("service_registry_code_base_url_uq", 1)
  @Column({ nullable: false })
  base_url: string;

  /**
   * Physical replica identity (arch-dynamic-port-fabric S1) — the container
   * hostname inside docker, host+boot-suffix on bare metal. Self-evident at
   * the brick (read from the OS, never configured), this column is the
   * DISCOVERY point: tests and operators read it here to force
   * deliverability to one replica (pin subjects `pin.<instance>.<subject>`,
   * proxy header `x-pb-instance-pin`). Nullable for mixed-version rows
   * registered before the doctrine — never guessed, never synthesized.
   */
  @Column({ nullable: true })
  instance_id?: string;

  /**
   * ROOT LEVEL the module belongs to (`part of`) — 'system' for platform
   * services, 'crm' for the CRM domain, … Combined with `code` it derives
   * the module's route prefix `/{part_of}/{code}`; service.register
   * validates every declared route_prefix/nav href/route against it.
   */
  @Column({ nullable: false })
  part_of: string;

  @Column({ pgType: "jsonb", nullable: false })
  endpoints: Record<string, unknown>;

  @Column({ nullable: true })
  name?: string;

  @Column({ nullable: true })
  description?: string;

  @Column({ nullable: true })
  author?: string;

  @Column({ nullable: true })
  github_repo_url?: string;

  @Column({ nullable: true })
  service_version?: string;

  /** Package name from the service's package.json (e.g. `primebrick-ai`) — with service_version it forms the canonical identity `{pkg_name}/{version}` used in service_registry and logs. */
  @Column({ nullable: true })
  pkg_name?: string;

  /** Capabilities declared in the service's package.json, refreshed at every service.register (e.g. ["llm_orchestrator","vectorizing_engine"]). */
  @Column({ pgType: "jsonb", nullable: false, defaultSql: "'[]'" })
  capabilities: string[];

  /**
   * Boot-time licensing self-declaration summarized from the service's
   * pack-time `licensing-manifest.json`, refreshed at every service.register.
   * Nullable: null means the artifact carries no readable licensing manifest —
   * an honest absence, never a registration blocker. Shape is the sdk
   * `LicensingSummary` wire contract (snake_case), stored verbatim.
   */
  @Column({ pgType: "jsonb", nullable: true })
  licensing?: LicensingSummary | null;

  /** PG schema ownership claim from the service's OWNED_SCHEMAS code contract (first = owned schema). The BE rejects registration when a claimed schema is owned by a different code or is a platform schema. Claim persists while the row exists — released by unregister or admin purge only. */
  @Column({ pgType: "text[]", nullable: false, defaultSql: "'{}'" })
  schemas: string[];

  @Column({ pgType: "boolean", nullable: false, defaultSql: "false" })
  is_behind_scaler: boolean;

  @Column({ nullable: false, defaultSql: "'unknown'" })
  status: string;

  @Column({ nullable: true, jsType: "instant" })
  last_health_check_at?: Date;

  @Column({ pgType: "boolean", nullable: false, defaultSql: "true" })
  is_enabled: boolean;

  @Column({ nullable: true })
  icon?: string;

  @Column({ nullable: false, defaultSql: "'icon'" })
  icon_type: string;

  @Column({ pgType: "boolean", nullable: false, defaultSql: "false" })
  is_reserved: boolean;

  /**
   * i18n key for the module's localized display name, resolved against the
   * module's own translation namespace (same contract as nav[].label_key).
   * Single source for every UI surface — breadcrumbs, app launcher, module
   * menus. Falls back to the raw `name` when absent or unresolved.
   */
  @Column({ nullable: true, pgType: "varchar" })
  label_key?: string;

  /**
   * Declared DEFAULT MODULE of its root level (`part_of`) — selecting the
   * app in the sidebar loads this module, which lands on nav[0].href.
   * At most one enabled row per part_of: keep-winner on register conflicts
   * (a second claimant is demoted to false, never rejected), demote-other
   * on admin flip.
   */
  @Column({ pgType: "boolean", nullable: false, defaultSql: "false" })
  is_default: boolean;

  /**
   * Wave-4 certification verdict of the latest `service.register`
   * (arch-module-certification §11.5): true only when the registration
   * carried a brick-runtime certificate + payload proof that verified
   * offline mathematically — certificate against the mesh-derived KMS
   * certification key, payload signature against the certified runtime
   * key. False covers both honest absence (unsigned artifact, observe-mode)
   * and the unverifiable substrate gap (mesh generation unknown locally);
   * `certification_detail` discriminates. Never touched by heartbeats —
   * the 30s periodic re-registration refreshes it by rendezvous-by-repetition.
   */
  @Column({ pgType: "boolean", nullable: false, defaultSql: "false" })
  certified: boolean;

  /**
   * Evidence jsonb of the certification verdict — for certified rows:
   * `{module_code, key_fingerprint, mesh_generation, verified_at}`; for
   * unverifiable rows: `{state:"unverifiable", reason}`; null for honest
   * absence. Audit surface, never a gate input.
   */
  @Column({ pgType: "jsonb", nullable: true })
  certification_detail?: Record<string, unknown> | null;
}
