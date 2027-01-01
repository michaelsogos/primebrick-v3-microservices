/**
 * Entity metadata for conformity_event — returned by
 * GET /api/v1/entities/conformity_event/meta. Pure data, no logic.
 * entities_ns "bedivere": the module OWNS bedivere.entities.* label keys.
 */
import type { EntityMeta } from "@primebrick/sdk";
import { withColumnConstraints } from "@primebrick/dal-pg";
import { ConformityEventEntity } from "../../domain/entities/registry.js";

const UPDATED_DESC = { key: "updated_at", dir: "desc" as const };

const F = (c: string) => `bedivere.entities.conformity_event.fields.${c}`;

export const conformityEventMeta: EntityMeta = withColumnConstraints({
  entity: "conformity_event",
  translation_key: "conformity_event",
  entities_ns: "bedivere",
  uid: "uuid",
  display_field: "subject_label",
  columns: [
    { key: "subject_type", label_key: F("subject_type"), type: "text", order: 10 },
    { key: "subject_label", label_key: F("subject_label"), type: "text", order: 20 },
    { key: "state", label_key: F("state"), type: "text", order: 30 },
    { key: "assigned_to", label_key: F("assigned_to"), type: "text", order: 40 },
    { key: "note", label_key: F("note"), type: "text", order: 50 },
  ],
  navigation: { group_path: ["security"] },
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, ConformityEventEntity);
