/**
 * Entity metadata for `document_template`. Label keys live in THIS
 * module's namespace — blaise.entities.document_template.fields.<column>
 * — written by the module's own blaise.translations patches.
 */
import type { EntityMeta } from "@primebrick/sdk";
import { withColumnConstraints } from "@primebrick/dal-pg";
import { DocumentTemplateEntity } from "../../domain/entities/registry.js";

const UPDATED_DESC = { key: "updated_at", dir: "desc" as const };
const F = (c: string) => `blaise.entities.document_template.fields.${c}`;

export const documentTemplateMeta: EntityMeta = withColumnConstraints({
  entity: "document_template",
  translation_key: "document_template",
  entities_ns: "blaise",
  uid: "uuid",
  display_field: "name",
  columns: [
    { key: "code", label_key: F("code"), type: "text", order: 10 },
    { key: "language_iso", label_key: F("language_iso"), type: "text", order: 20 },
    { key: "name", label_key: F("name"), type: "text", order: 30 },
    { key: "description", label_key: F("description"), type: "text", order: 40 },
    { key: "enabled", label_key: F("enabled"), type: "boolean", order: 50 },
  ],
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, DocumentTemplateEntity);
