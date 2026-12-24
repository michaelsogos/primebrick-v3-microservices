/**
 * NamespaceEntity — avalon.namespaces: the logical disk — governance boundary
 * (tenant/retention/visibility). Transcription of the T3 artifact schema.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, Unique, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("namespaces", "avalon")
@AuditTrail()
export class NamespaceEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Unique()
  @Column({ length: 80, nullable: false })
  code!: string;

  @Column({ length: 255, nullable: false })
  display_name!: string;

  @Column({ nullable: true })
  description?: string;

  @Column({ pgType: "uuid", nullable: true })
  org_uuid?: UUID;

  @Column({ pgType: "uuid", nullable: true })
  owner_user_uuid?: UUID;

  @Column({ length: 80, nullable: true })
  owning_module?: string;

  @Column({ length: 32, nullable: false, defaultSql: "'private'" })
  visibility!: string;

  @Column({ jsType: "bigint", nullable: true })
  default_retention_days?: bigint;

  @Column({ pgType: "jsonb", nullable: false, defaultSql: "'{}'::jsonb" })
  lifecycle_policy!: Record<string, unknown>;

  @Column({ length: 32, nullable: false, defaultSql: "'active'" })
  status!: string;
}
