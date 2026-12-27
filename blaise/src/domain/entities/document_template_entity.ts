/**
 * DocumentTemplateEntity — blaise.document_templates: the brick-owned
 * document template identity. The typst SOURCE never lives here — it is a
 * file in avalon (file doctrine: heavy content in object storage, the PG
 * row carries the reference as a trace). Versions come free from avalon's
 * object version chain — every save of the source is a new version, the
 * row just points at the object.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, Unique, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("document_templates", "blaise")
@AuditTrail()
export class DocumentTemplateEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Unique()
  @Column({ length: 120, nullable: false })
  code!: string;

  @Column({ length: 10, nullable: false })
  language_iso!: string;

  @Column({ length: 200, nullable: false })
  name!: string;

  @Column({ nullable: true })
  description?: string;

  @Column({ pgType: "jsonb", nullable: false, defaultSql: "'{}'::jsonb" })
  variables!: Record<string, unknown>;

  @Column({ pgType: "uuid", nullable: true })
  source_object_uuid?: UUID;

  @Column({ length: 64, nullable: true })
  source_sha256?: string;

  /**
   * Assembler vocabulary key — WHEN set, the generation worker runs the
   * named brick-internal assembler before render and passes its output to
   * the template as the `federation` sys.input. NULL means a plain template:
   * renders only what the caller payload carries. The vocabulary is a
   * closed brick-owned set (never caller-controlled input): the template
   * artifact itself declares which platform truth it consumes, via the
   * `<code>.assembly.json` sidecar the boot deposit reads.
   */
  @Column({ length: 80, nullable: true })
  assembly?: string;

  @Column({ pgType: "boolean", nullable: false, defaultSql: "true" })
  enabled!: boolean;

  /** Document class — closed vocabulary in code: 'compliance' triggers the
   *  dual-custody archive deposit (P6 ratifiche D1-A/D2-A); null/absent is
   *  an ordinary user-drive document. Never a db CHECK — extension means a
   *  union member plus redeploy, never a schema redesign. */
  @Column({ length: 40, nullable: true })
  document_class?: string;
}
