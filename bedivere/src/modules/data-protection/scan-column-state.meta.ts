/**
 * Entity metadata for scan_column_state — the privacy scan catalog rows.
 * The exposure is read-only by construction (compliance_artifact precedent):
 * machine-written through the catalog refresh, no human write path exists.
 * entities_ns "bedivere": the module OWNS bedivere.entities.* label keys.
 */
import type { EntityMeta } from "@primebrick/sdk";
import { withColumnConstraints } from "@primebrick/dal-pg";
import { ScanColumnStateEntity } from "../../domain/entities/scan_column_state_entity.js";

const UPDATED_DESC = { key: "updated_at", dir: "desc" as const };

const F = (c: string) => `bedivere.entities.scan_column_state.fields.${c}`;

export const scanColumnStateMeta: EntityMeta = withColumnConstraints({
  entity: "scan_column_state",
  translation_key: "scan_column_state",
  entities_ns: "bedivere",
  uid: "uuid",
  display_field: "column_name",
  columns: [
    { key: "service_code", label_key: F("service_code"), type: "text", order: 10 },
    { key: "entity", label_key: F("entity"), type: "text", order: 20 },
    { key: "column_name", label_key: F("column_name"), type: "text", order: 30 },
    { key: "status", label_key: F("status"), type: "text", order: 40 },
    { key: "suspected_type", label_key: F("suspected_type"), type: "text", order: 50 },
    { key: "evidence_grade", label_key: F("evidence_grade"), type: "text", order: 60 },
    { key: "scan_rate", label_key: F("scan_rate"), type: "number", order: 70 },
    { key: "consecutive_clean", label_key: F("consecutive_clean"), type: "number", order: 80 },
    { key: "hits", label_key: F("hits"), type: "number", order: 90 },
    { key: "last_scan_at", label_key: F("last_scan_at"), type: "datetime", order: 100 },
    { key: "last_hit_at", label_key: F("last_hit_at"), type: "datetime", order: 110 },
  ],
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, ScanColumnStateEntity);
