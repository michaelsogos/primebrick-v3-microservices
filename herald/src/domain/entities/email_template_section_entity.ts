import {
  Column,
  Entity,
  Key,
  Unique,
  UniqueIndex,
  type UUID,
  EntityBase,
  Auditable,
  Deletable,
} from "@primebrick/dal-pg";

/**
 * email_template_sections — reusable branded fragments (header|footer) that
 * templates reference by code. The CONTENT never lives here: the template IS
 * the content (user-ratified model SEC1, 2026-12-10) — only shared fragments
 * are externalized. Composition is resolved lazily at render time, so editing
 * a shared section propagates to every template without re-saving anything.
 */
@Entity("email_template_sections")
@UniqueIndex({ name: "uq_email_template_sections_code_lang_kind" })
export class EmailTemplateSectionEntity
  extends Deletable(Auditable(EntityBase)) {
  @Key()
  @Column({ pgType: "uuid" })
  uuid: UUID;

  @Unique("uq_email_template_sections_code_lang_kind", 1)
  @Column({ length: 100, nullable: false })
  code: string;

  @Unique("uq_email_template_sections_code_lang_kind", 2)
  @Column({ length: 10, nullable: false })
  language_iso: string;

  @Unique("uq_email_template_sections_code_lang_kind", 3)
  @Column({ length: 10, nullable: false })
  kind: string;

  @Column({ nullable: false })
  mjml_source: string;
}
