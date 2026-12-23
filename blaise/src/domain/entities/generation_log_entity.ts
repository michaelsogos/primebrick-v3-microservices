/**
 * GenerationLogEntity — blaise.generation_logs: the user-visible log page
 * surface (R.3 — Blaise-domain, never cross-domain writes). For every
 * generated document: which template and which exact source version/sha256
 * produced it, the avalon reference of the PDF in the user's drive, and
 * the mail delivery state. The PDF bytes never live here (file doctrine).
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("generation_logs", "blaise")
@AuditTrail()
export class GenerationLogEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ pgType: "uuid", nullable: true })
  request_uuid?: UUID;

  @Column({ pgType: "uuid", nullable: true })
  template_uuid?: UUID;

  @Column({ pgType: "int4", nullable: true })
  template_version?: number;

  @Column({ length: 64, nullable: true })
  template_sha256?: string;

  @Column({ pgType: "uuid", nullable: true })
  output_object_uuid?: UUID;

  @Column({ length: 32, nullable: true })
  delivery_channel?: string;

  @Column({ length: 32, nullable: true })
  delivery_state?: string;

  @Column({ pgType: "int4", nullable: true })
  page_count?: number;

  @Column({ jsType: "bigint", nullable: true })
  bytes?: bigint;

  @Column({ pgType: "int4", nullable: true })
  duration_ms?: number;

  @Column({ nullable: true })
  error?: string;
}
