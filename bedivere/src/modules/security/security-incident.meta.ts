/**
 * Entity metadata for security_incident — returned by
 * GET /api/v1/entities/security_incident/meta. Pure data, no logic.
 * entities_ns "bedivere": the module OWNS bedivere.entities.* label keys.
 */
import type { EntityMeta } from "@primebrick/sdk";
import { withColumnConstraints } from "@primebrick/dal-pg";
import { SecurityIncidentEntity } from "../../domain/entities/registry.js";

const UPDATED_DESC = { key: "updated_at", dir: "desc" as const };

const F = (c: string) => `bedivere.entities.security_incident.fields.${c}`;

export const securityIncidentMeta: EntityMeta = withColumnConstraints({
  entity: "security_incident",
  translation_key: "security_incident",
  entities_ns: "bedivere",
  uid: "uuid",
  display_field: "title",
  columns: [
    { key: "title", label_key: F("title"), type: "text", order: 10 },
    { key: "state", label_key: F("state"), type: "text", order: 20 },
    { key: "awareness_at", label_key: F("awareness_at"), type: "datetime", order: 30 },
    { key: "authority_deadline", label_key: F("authority_deadline"), type: "datetime", order: 40 },
    { key: "affected_records_estimate", label_key: F("affected_records_estimate"), type: "number", order: 50 },
    { key: "subjects_required", label_key: F("subjects_required"), type: "boolean", order: 60 },
    { key: "confirmed_at", label_key: F("confirmed_at"), type: "datetime", order: 70 },
    { key: "authority_notified_at", label_key: F("authority_notified_at"), type: "datetime", order: 80 },
  ],
  navigation: { group_path: ["security"] },
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, SecurityIncidentEntity);
