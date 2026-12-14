/**
 * ObjectEntity — storage.objects: logical versioned object identity.
 * Bytes never live here — physical addressing is on object_versions.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("objects", "storage")
@AuditTrail()
export class ObjectEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ pgType: "uuid", nullable: false })
  namespace_uuid!: UUID;

  @Column({ nullable: false })
  key!: string;

  @Column({ pgType: "uuid", nullable: true })
  owner_user_uuid?: UUID;

  @Column({ pgType: "uuid", nullable: true })
  org_uuid?: UUID;

  @Column({ length: 80, nullable: true })
  owning_module?: string;

  @Column({ length: 32, nullable: false, defaultSql: "'private'" })
  visibility!: string;

  @Column({ pgType: "uuid", nullable: true })
  current_version_uuid?: UUID;

  @Column({ jsType: "instant", nullable: true })
  retention_until?: Date;

  @Column({ length: 32, nullable: true })
  retention_mode?: string;

  @Column({ pgType: "boolean", nullable: false, defaultSql: "false" })
  legal_hold!: boolean;

  @Column({ length: 120, nullable: true })
  entity_table?: string;

  @Column({ pgType: "uuid", nullable: true })
  entity_uuid?: UUID;

  @Column({ pgType: "jsonb", nullable: false, defaultSql: "'{}'::jsonb" })
  metadata!: Record<string, unknown>;
}
