/**
 * RetentionPolicyEntity — avalon.retention_policies: version-retention
 * governance (S-QUOTA+RETENTION, ratifiche utente verbatim 2026-12-20).
 * object_uuid NULL = the GLOBAL default singleton; a row per object is the
 * per-file override (D2=C) and always wins. shapes: off / by_count /
 * by_date — HISTORIC versions only, the current version is never counted,
 * never purged.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("retention_policies", "avalon")
@AuditTrail()
export class RetentionPolicyEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ pgType: "uuid", nullable: true })
  object_uuid?: UUID;

  @Column({ length: 16, nullable: false })
  shape!: string;

  @Column({ pgType: "integer", nullable: true })
  keep_versions?: number;

  @Column({ nullable: true })
  keep_interval?: string;
}
