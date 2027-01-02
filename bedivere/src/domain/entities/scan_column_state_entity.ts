/**
 * ScanColumnStateEntity — bedivere.scan_column_states: the privacy scan
 * catalog (feature-privacy-b3b4-foundations M-DP.3c, design ratified
 * 2027-01-04). One row per (service_code, entity, column_name) discovered
 * in the federated `endpoints.data_inventory` census.
 *
 * Persistence doctrine: this table carries ONLY non-derivable truth —
 * the machine state, the graduation physics counters, and the operator
 * exemption record. Census facts (column names, pg types, declared
 * secured/opt-out) are NEVER copied here: they recompose at every refresh
 * from service_registry, and stale copies would be drift by construction.
 *
 * Machine-written only — the exposure is read-only (compliance_artifact
 * precedent): the operator never edits scan physics by hand, the exemption
 * arrives through the conformity surface lifecycle, never through this
 * table's write path.
 *
 * Retirement is soft by platform doctrine (spegniamo, mai distruggiamo):
 * a column vanishing from the census soft-deletes its row — the history
 * stays auditable, and a reappearing column starts fresh in watching
 * because schema evolution makes the old evidence meaningless.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

export const SCAN_STATUSES = [
  "watching",
  "trusted_clean",
  "confirmed_sensitive",
  "resolved_protected",
  "resolved_optout",
  "resolved_exempt",
] as const;
export type ScanColumnStatus = (typeof SCAN_STATUSES)[number];

export const SCAN_EVIDENCE_GRADES = ["vocab-strong", "vocab-weak", "pg-hint", "content-confirmed"] as const;

@Entity("scan_column_states", "bedivere")
@AuditTrail()
export class ScanColumnStateEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  /** Owning service code — the brick whose federated census discovered
   *  this column (service_registry.endpoints.data_inventory). */
  @Column({ length: 40, nullable: false })
  service_code!: string;

  /** Entity api name within the owning service. */
  @Column({ length: 80, nullable: false })
  entity!: string;

  /** Physical column key. */
  @Column({ length: 80, nullable: false })
  column_name!: string;

  /** Machine state — closed vocabulary in code (SCAN_STATUSES), never a
   *  db CHECK: extension means a union member + redeploy. */
  @Column({ length: 24, nullable: false })
  status!: string;

  /** The vocabulary type of the standing suspicion/anomaly — null when the
   *  column is clean-slate. One precise type, never "sensitive" generic. */
  @Column({ length: 40, nullable: true })
  suspected_type?: string;

  /** How the standing suspicion was established — vocab-strong / vocab-weak
   *  / pg-hint / content-confirmed (closed union SCAN_EVIDENCE_GRADES). */
  @Column({ length: 20, nullable: true })
  evidence_grade?: string;

  /** Stateless-sampling denominator — 1 scans every write, 128 the floor.
   *  Graduation physics in scan-state-machine.ts, never admin configuration. */
  @Column({ pgType: "int4", nullable: false, defaultSql: "1" })
  scan_rate!: number;

  /** Consecutive clean scans since the last hit or (re)watch start. */
  @Column({ pgType: "int4", nullable: false, defaultSql: "0" })
  consecutive_clean!: number;

  /** Total writes evaluated since (re)watch start. */
  @Column({ pgType: "int8", nullable: false, defaultSql: "0" })
  writes_seen!: bigint;

  /** Total content hits since (re)watch start. */
  @Column({ pgType: "int4", nullable: false, defaultSql: "0" })
  hits!: number;

  /** Last scan evaluation instant — distinct from row mutation. */
  @Column({ jsType: "instant", nullable: true })
  last_scan_at?: Date;

  /** Last hit instant — the hysteresis evidence. */
  @Column({ jsType: "instant", nullable: true })
  last_hit_at?: Date;

  /** Operator exemption record — the ONLY resolution that never arrives
   *  from the census: the conformity-surface ignore-with-reason, audited.
   *  Null unless status is resolved_exempt. */
  @Column({ nullable: true })
  exempt_reason?: string;

  @Column({ nullable: true })
  exempt_actor?: string;

  @Column({ jsType: "instant", nullable: true })
  exempt_at?: Date;
}
