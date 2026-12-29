/**
 * QuotaPolicyEntity — avalon.quota_policies: hard quota governance per DISCO
 * (S-QUOTA+RETENTION, F4 + D1=A ratifiche utente verbatim 2026-12-20).
 * namespace_uuid NULL = the GLOBAL default for PERSONAL disks, carrying the
 * warn thresholds (remaining-percent, configurable — the final block never
 * is). A row per namespace is the disk override and always wins. Ownerless
 * platform namespaces are never capped implicitly.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("quota_policies", "avalon")
@AuditTrail()
export class QuotaPolicyEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ pgType: "uuid", nullable: true })
  namespace_uuid?: UUID;

  @Column({ pgType: "bigint", nullable: false })
  cap_bytes!: bigint;

  @Column({ pgType: "integer", nullable: true })
  warn_remaining_pct_notice?: number;

  @Column({ pgType: "integer", nullable: true })
  warn_remaining_pct_warning?: number;

  @Column({ pgType: "integer", nullable: true })
  warn_remaining_pct_critical?: number;

  // R7.2 (D4 ratifica verbatim): the per-disk upload size cap is admin
  // governance riding the SAME policy row as the quota — NULL means no
  // disk-specific cap, resolution falls to the global row then the
  // max_upload_bytes config default.
  @Column({ pgType: "bigint", nullable: true })
  max_upload_bytes?: bigint;
}
