/**
 * ScanEventEntity — storage.scan_events: append-only scan audit per layer.
 * The scan ledger is itself the audit — no separate trail, no soft-delete.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("scan_events", "storage")
export class ScanEventEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ pgType: "uuid", nullable: false })
  object_version_uuid!: UUID;

  @Column({ length: 32, nullable: false })
  layer!: string;

  @Column({ length: 16, nullable: false })
  result!: string;

  @Column({ length: 80, nullable: false })
  engine!: string;

  @Column({ length: 120, nullable: true })
  signature_version?: string;

  @Column({ pgType: "jsonb", nullable: false, defaultSql: "'{}'::jsonb" })
  detail!: Record<string, unknown>;
}
