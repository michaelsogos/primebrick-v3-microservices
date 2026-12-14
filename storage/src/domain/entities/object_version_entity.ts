/**
 * ObjectVersionEntity — storage.object_versions: immutable byte identity.
 * Identity columns are trigger-enforced immutable; scan metadata evolves.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("object_versions", "storage")
@AuditTrail()
export class ObjectVersionEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ pgType: "uuid", nullable: false })
  object_uuid!: UUID;

  @Column({ jsType: "bigint", nullable: false })
  version_seq!: bigint;

  @Column({ length: 120, nullable: false })
  physical_bucket!: string;

  @Column({ nullable: false })
  physical_key!: string;

  @Column({ jsType: "bigint", nullable: false })
  size_bytes!: bigint;

  @Column({ pgType: "char", length: 64, nullable: false })
  sha256!: string;

  @Column({ length: 255, nullable: false })
  mime!: string;

  @Column({ length: 16, nullable: false, defaultSql: "'pending'" })
  scan_state!: string;

  @Column({ pgType: "jsonb", nullable: false, defaultSql: "'{}'::jsonb" })
  scan_detail!: Record<string, unknown>;

  @Column({ length: 80, nullable: true })
  scan_engine?: string;

  @Column({ length: 120, nullable: true })
  scan_signature_version?: string;

  @Column({ jsType: "instant", nullable: true })
  scanned_at?: Date;
}
