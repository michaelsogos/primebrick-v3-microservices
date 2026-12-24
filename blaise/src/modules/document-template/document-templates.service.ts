/**
 * document-templates.service — `document_template` domain service on
 * `DomainService`. Transport-free; consumed by the entity router.
 * `@AuditTrail()` on the entity turns trail writes on — the engine gates
 * on the decorator, not on a configured port.
 */
import { DomainService } from "@primebrick/dal-pg";
import { entityActor } from "../../db/entity-repo.js";
import { DocumentTemplateEntity } from "../../domain/entities/registry.js";
import { documentTemplateMeta } from "./document-template.meta.js";

export class DocumentTemplatesService extends DomainService<DocumentTemplateEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: DocumentTemplateEntity,
      actor: entityActor,
      list: {
        meta: documentTemplateMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}
