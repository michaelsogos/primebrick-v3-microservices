/**
 * Entity metadata for compliance_artifact — returned by
 * GET /api/v1/entities/compliance_artifact/meta. Pure data, no logic.
 * entities_ns "bedivere": the module OWNS bedivere.entities.* label keys.
 */
import type { EntityMeta } from "@primebrick/sdk";
import { withColumnConstraints } from "@primebrick/dal-pg";
import { ComplianceArtifactEntity } from "../../domain/entities/compliance_artifact_entity.js";

const UPDATED_DESC = { key: "created_at", dir: "desc" as const };

const F = (c: string) => `bedivere.entities.compliance_artifact.fields.${c}`;

export const complianceArtifactMeta: EntityMeta = withColumnConstraints({
  entity: "compliance_artifact",
  translation_key: "compliance_artifact",
  entities_ns: "bedivere",
  uid: "uuid",
  display_field: "file_name",
  columns: [
    { key: "file_name", label_key: F("file_name"), type: "text", order: 10 },
    { key: "template_code", label_key: F("template_code"), type: "text", order: 20 },
    { key: "document_class", label_key: F("document_class"), type: "text", order: 30 },
    { key: "file_path", label_key: F("file_path"), type: "text", order: 40 },
    { key: "bytes", label_key: F("bytes"), type: "number", order: 50 },
    { key: "sha256", label_key: F("sha256"), type: "text", order: 60 },
    { key: "generated_at", label_key: F("generated_at"), type: "datetime", order: 70 },
    { key: "created_at", label_key: F("created_at"), type: "datetime", order: 80 },
  ],
  navigation: { group_path: ["compliance"] },
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, ComplianceArtifactEntity);
