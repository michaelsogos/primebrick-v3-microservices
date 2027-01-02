/**
 * `organizations` — the platform organization registry (local-pure).
 *
 * Organizations are local-pure in the ory era: the organization is a platform
 * grouping concept, not an identity-store object — the composite login
 * `{org}:{username}` is a credential identifier, not a mirror reference.
 *
 * Why the internal `uuid` exists:
 *   - `idp_code` is the flat organization name users type (e.g. "acme").
 *     To keep the API surface stable and to avoid leaking external names in
 *     audit fields (`created_by`, `updated_by`, ...), we generate our own
 *     internal `uuid` per organization and use *only* that across the
 *     application.
 *
 * Resolution flow:
 *   - `uuid` is used for all internal operations (Repository, API endpoints, audit fields)
 *   - `idp_code` is the organization login key (immutable after creation)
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
  Calculated,
  EntityBase,
  Auditable,
  Deletable,
} from "@primebrick/dal-pg";
import { Cached } from "@primebrick/sdk";

@PublicEntity("organizations")
@AuditTrail()
@Cached(300_000) // 5 min TTL — mutable entity
export class OrganizationEntity
  extends Deletable(Auditable(EntityBase)) {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID; // Internal Primebrick UUID (used for all operations, audit fields, API endpoints)

  @Unique()
  @Column({ length: 255, nullable: false })
  idp_code: string; // the flat organization login key (e.g., "acme") — immutable after creation

  @Column({ length: 255, nullable: true })
  idp_owner?: string; // legacy owner segment of the era-casdoor composite key (e.g., "admin") — retained for schema continuity

  @Column({ length: 255, nullable: true })
  idp_name?: string; // the flat organization name (e.g., "acme")

  @Column({ length: 255, nullable: true })
  display_name?: string;

  @Column({ length: 2048, nullable: true })
  website_url?: string;

  @Column({ nullable: true })
  avatar?: string;

  @SynchronizableField(SynchronizableFieldType.LAST_SYNCED_AT)
  @Column({ nullable: true })
  last_synced_at?: Date;

  /** Active member count — SQL projection over `user_profiles.idp_org`
   *  (the same correlation the old `aggregates` JOIN+COUNT expressed,
   *  minus the join/group-by cost). */
  @Calculated(
    `(SELECT count(*)::int FROM public.user_profiles u WHERE u.idp_org = {self}.idp_code AND u.deleted_at IS NULL AND u.suspended_at IS NULL)`,
    { pgType: "int4" },
  )
  user_count?: number;

  // Audit fields






}
