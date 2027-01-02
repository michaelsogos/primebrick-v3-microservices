
import type { UUID } from "@primebrick/dal-pg";
import {
  Entity,
  PublicEntity,
  Key,
  Column,
  Unique,
  SynchronizableField,
  SynchronizableFieldType,
  AuditTrail,
  EntityBase,
  Auditable,
} from "@primebrick/dal-pg";

/**
 * Maps IDP roles (from JWT) to Primebrick permissions.
 *
 * This table is the single source of truth for role-to-permission mappings.
 * The frontend will provide a UI to manage these mappings.
 *
 * Design (follows the standard Primebrick entity key convention — see
 * `organization_entity.ts` and `user_profile_entity.ts`):
 *   - id:        Internal bigserial PK, NEVER exposed externally (FK joins only).
 *   - uuid:      Internal Primebrick UUID, used for all API endpoints, audit
 *                fields, and the FE EntityListTable uid. Generated on insert.
 *   - idp_role:  The exact role name as emitted by the IDP in the JWT
 *                (case-sensitive). The unique key (analogous to
 *                `idp_code` on orgs/users). Immutable after creation.
 *   - idp_org:   The organization key the role belongs to (selected from
 *                the org combobox in the FE role form).
 *                purposes; the RBAC lookup is by idp_role alone (JWT roles_path
 *                provides role names as plain strings). Nullable for backward
 *                compat with existing seed rows.
 *   - permissions: JSON array of permission strings (e.g. ["customers:list", "customers:read"])
 *   - is_admin: When true, this role grants ALL permissions (super-user)
 *   - last_synced_at: legacy sync timestamp of the retired identity-provider
 *                coupling — retained for schema continuity
 *   - created_by/updated_by: Audit fields populated via AsyncLocalStorage
 *
 * NOTE: This entity uses HARD DELETE only (no `deleted_at`/`deleted_by`).
 * Rationale: role deletion is irreversible — roles are local-pure permission
 * truth and a hard delete keeps the lifecycle unambiguous. This is a
 * deliberate, documented deviation from the org/user soft-delete pattern.
 */
@PublicEntity("role_mappings")
@AuditTrail()
export class RoleMappingEntity
  extends Auditable(EntityBase) {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID; // Internal Primebrick UUID (used for all operations, audit fields, API endpoints)

  @Unique()
  @Column({ length: 255, nullable: false })
  idp_role!: string;

  @Column({ length: 255, nullable: true })
  idp_org?: string;

  @Column({ length: 255, nullable: true })
  label_key?: string;

  @Column({ pgType: "jsonb", nullable: false })
  permissions!: string[];

  @Column({ pgType: "boolean", nullable: false, defaultSql: "false" })
  is_admin!: boolean;

  @SynchronizableField(SynchronizableFieldType.LAST_SYNCED_AT)
  @Column({ nullable: true })
  last_synced_at?: Date;





}
