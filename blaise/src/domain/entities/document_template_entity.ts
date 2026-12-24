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

  @Column({ pgType: "boolean", nullable: false, defaultSql: "true" })
  enabled!: boolean;
}
