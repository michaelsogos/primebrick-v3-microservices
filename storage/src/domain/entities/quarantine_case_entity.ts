/**
 * QuarantineCaseEntity — storage.quarantine_cases: compliance archive for
 * infected/investigated objects. Physical separation, explicit resolution.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("quarantine_cases", "storage")
@AuditTrail()
export class QuarantineCaseEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ pgType: "uuid", nullable: false })
  object_uuid!: UUID;

  @Column({ pgType: "uuid", nullable: false })
  object_version_uuid!: UUID;

  @Column({ length: 32, nullable: false, defaultSql: "'open'" })
  status!: string;

  /** Immutable discriminator stamped at creation (S4.5): 'infected' for AV
   *  detections, 'scan_error' for retry-exhausted scan failures. Drives the
   *  console grouping; survives later reclassification by design. */
  @Column({ length: 16, nullable: false, defaultSql: "'infected'" })
  case_type!: string;

  @Column({ nullable: false })
  reason!: string;

  @Column({ length: 80, nullable: true })
  engine?: string;

  @Column({ length: 120, nullable: true })
  signature_version?: string;

  /** Denormalized notification snapshot (S4 quarantine wiring, D1 ratified
   *  2026-12-18) — extends the EXISTING case-snapshot pattern (engine /
   *  signature_version / reason are already facts-at-opening copies). The
   *  automatic entity event on case create then carries a mail-ready
   *  payload with zero authored emission: the logical filename the admin
   *  knows, the namespace, the sha256 IOC. Written once at case insert by
   *  the scan-writeback transaction, never mutated — the case is the
   *  snapshot of what happened, readable when the scan is long past.
   *  Nullable: cases opened before the wiring carry no snapshot. */
  @Column({ nullable: true })
  object_key?: string;

  @Column({ length: 80, nullable: true })
  namespace_code?: string;

  @Column({ pgType: "char", length: 64, nullable: true })
  sha256?: string;

  @Column({ jsType: "bigint", nullable: true })
  size_bytes?: bigint;

  @Column({ jsType: "instant", nullable: false })
  retention_until!: Date;

  @Column({ pgType: "uuid", nullable: true })
  acknowledged_by?: UUID;

  @Column({ jsType: "instant", nullable: true })
  acknowledged_at?: Date;

  @Column({ nullable: true })
  resolution_notes?: string;

  @Column({ jsType: "instant", nullable: true })
  notification_requested_at?: Date;

  @Column({ jsType: "instant", nullable: true })
  notification_sent_at?: Date;

  @Column({ nullable: true })
  notification_error?: string;
}
