/**
 * ComplianceArtifactEntity — bedivere.compliance_artifacts: the custody
 * record of the compliance archive (arch-compliance-center-document-generation
 * P6, ratifiche utente D1-A/D2-A 2026-12-26). Every compliance-class document
 * the platform generates (Art. 30 registry, breach reports) is custody-dual:
 * the requester's copy in their personal Downloads AND this archive copy —
 * the bytes live in `protected-bedivere/compliance-archive/` on avalon, this
 * row is the queryable custody truth: what was archived, for whom, when,
 * with which integrity digest.
 *
 * Custody semantics by design:
 *   - rows are MACHINE-WRITTEN ONLY through the `bedivere.custody.deposit`
 *     intake — the entity API exposes no write routes, so no human write
 *     grant exists in the permission registry at all;
 *   - retention is infinite by ratification (retention-zero postura ammessa
 *     2026-12-23): no purge job, no retention decl — the row outlives every
 *     operational cleanup;
 *   - the row is written ONLY after the avalon deposit succeeded — a failed
 *     deposit throws inside the intake and the durable redelivers, never a
 *     partial row.
 *
 * The audit chain is free by construction (@AuditTrail — ratifica 2026-12-23
 * "audit trail ovunque").
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

export const DOCUMENT_CLASSES = ["compliance"] as const;
export type DocumentClass = (typeof DOCUMENT_CLASSES)[number];

@Entity("compliance_artifacts", "bedivere")
@AuditTrail()
export class ComplianceArtifactEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  /** The generation this artifact was born from — blaise.generation_logs
   *  uuid carried as a plain reference column (cross-schema by doctrine:
   *  never a FK, the linkage is queryable evidence). */
  @Column({ pgType: "uuid", nullable: false })
  generation_log_uuid!: string;

  /** Template that produced the document — closed vocabulary lives in
   *  blaise; here it is an evidentiary string. */
  @Column({ length: 120, nullable: false })
  template_code!: string;

  /** The human who requested the generation — the archive is org-class
   *  custody, but the requester dimension stays queryable evidence. */
  @Column({ pgType: "uuid", nullable: true })
  requester_user_uuid?: string;

  /** The avalon object identity of the archive copy in protected-bedivere. */
  @Column({ pgType: "uuid", nullable: false })
  object_uuid!: string;

  /** The in-drive key the bytes were deposited at — the custody path is
   *  evidence for the operator and for dispute reconstruction. */
  @Column({ nullable: false })
  file_path!: string;

  /** SHA-256 hex of the deposited bytes — the integrity proof: what was
   *  archived is exactly what was generated, verifiable at any time. */
  @Column({ length: 64, nullable: false })
  sha256!: string;

  /** Byte size of the archived document — bigint end-to-end: pg bigint
   *  pairs the bigint TS annotation (validator enforced), ext-json carries
   *  it over the wire natively, write boundary converts with BigInt(). */
  @Column({ pgType: "bigint", nullable: false })
  bytes!: bigint;

  /** The original file name the requester received — evidence continuity
   *  between the user copy and the archive copy. */
  @Column({ nullable: false })
  file_name!: string;

  /** Document class of the custody — closed vocabulary in code
   *  (DOCUMENT_CLASSES), never a db CHECK: extension means a union member
   *  plus redeploy, never a schema redesign. Slice-1 carries only
   *  'compliance'; the column exists so future classes never redesign. */
  @Column({ length: 40, nullable: false, defaultSql: "'compliance'" })
  document_class!: string;

  /** Instant the generation completed — distinct from row creation: the
   *  custody chain measures generation-time truth, not intake-time. */
  @Column({ pgType: "timestamptz", nullable: true })
  generated_at?: Date;
}
