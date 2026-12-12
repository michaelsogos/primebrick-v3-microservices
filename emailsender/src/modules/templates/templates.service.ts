/**
 * templates.service — `email_template` domain service on `DomainService`.
 * Transport-free; consumed by the entity router.
 *
 * `email_template` is `Auditable`-columns (created_by/updated_at/version
 * stamped via `actor`) but has NO `email_templates_audit` trail table BY
 * REQUIREMENT — entities may be audit-columned without a trail. The
 * `auditPort` seam (the documented per-entity variation point in
 * EntityServiceConfig) suppresses the default table writer so writes
 * don't log `[DAL Audit Error]` on the intentionally-absent table.
 *
 * R2 save-time enforcement (ratified design): malformed authoring can
 * never enter the database — mjml fragments must pass strict validation
 * and section refs must resolve to existing sections of the correct kind.
 */
import { DomainService, Filter, field, type Repository } from "@primebrick/dal-pg";
import { entityActor } from "../../db/entity-repo.js";
import { EmailTemplateEntity } from "../../domain/entities/email_template_entity.js";
import { EmailTemplateSectionEntity } from "../../domain/entities/email_template_section_entity.js";
import { templateMeta } from "./template.meta.js";
import { validateMjmlFragment } from "./render-pipeline.js";

export class TemplatesService extends DomainService<EmailTemplateEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: EmailTemplateEntity,
      actor: entityActor,
      // No `email_templates_audit` table by requirement — silence the
      // default trail writer (writes still stamp the Auditable columns via
      // actor).
      auditPort: { writeAudit: async () => ({ key: 0n, changed_at: new Date(0) }) },
      list: {
        meta: templateMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }

  private async assertWriteValid(body: Record<string, unknown>): Promise<void> {
    const source = body.content_mjml;
    if (typeof source === "string" && source.length > 0) {
      const errors = await validateMjmlFragment(source);
      if (errors.length > 0) {
        throw new Error(`template content_mjml rejected by strict validation: ${errors.join("; ")}`);
      }
    }
    for (const col of ["header_section_code", "footer_section_code"] as const) {
      const ref = body[col];
      if (typeof ref !== "string" || ref.length === 0) continue;
      const kind = col === "header_section_code" ? "header" : "footer";
      const rows = await this.svcFor(EmailTemplateSectionEntity).query<EmailTemplateSectionEntity>(null, {
        filters: [
          Filter.fieldValue(field(EmailTemplateSectionEntity, "code"), "=", ref),
          Filter.fieldValue(field(EmailTemplateSectionEntity, "kind"), "=", kind),
        ],
      });
      if (rows.length === 0) {
        throw new Error(`template ${col} references missing ${kind} section '${ref}' — broken refs never enter the DB`);
      }
    }
  }

  override async create(body: Record<string, unknown>, tx?: Repository) {
    await this.assertWriteValid(body);
    return super.create(body, tx);
  }

  override async update(uuid: string, body: Record<string, unknown> & { version: bigint }, tx?: Repository) {
    await this.assertWriteValid(body);
    return super.update(uuid, body, tx);
  }
}
