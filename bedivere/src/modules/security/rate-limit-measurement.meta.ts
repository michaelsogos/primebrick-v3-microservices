/**
 * Entity metadata for rate_limit_measurement — returned by
 * GET /api/v1/entities/rate_limit_measurement/meta. Pure data, no logic.
 * entities_ns "bedivere": the module OWNS bedivere.entities.* label keys.
 */
import type { EntityMeta } from "@primebrick/sdk";
import { withColumnConstraints } from "@primebrick/dal-pg";
import { RateLimitMeasurementEntity } from "../../domain/entities/rate_limit_measurement_entity.js";

const F = (c: string) => `bedivere.entities.rate_limit_measurement.fields.${c}`;

export const rateLimitMeasurementMeta: EntityMeta = withColumnConstraints({
  entity: "rate_limit_measurement",
  translation_key: "rate_limit_measurement",
  entities_ns: "bedivere",
  uid: "uuid",
  display_field: "sweep_at",
  columns: [
    { key: "sweep_at", label_key: F("sweep_at"), type: "datetime", order: 10 },
    { key: "traffic_class", label_key: F("traffic_class"), type: "text", order: 20 },
    { key: "active_keys", label_key: F("active_keys"), type: "number", order: 30 },
    { key: "max_count", label_key: F("max_count"), type: "number", order: 40 },
    { key: "over_threshold_keys", label_key: F("over_threshold_keys"), type: "number", order: 50 },
    { key: "near_threshold_keys", label_key: F("near_threshold_keys"), type: "number", order: 60 },
    { key: "canonical_points", label_key: F("canonical_points"), type: "number", order: 70 },
    { key: "canonical_duration_sec", label_key: F("canonical_duration_sec"), type: "number", order: 80 },
  ],
  navigation: { group_path: ["security"] },
  table: { default_view: "table", default_sort: { key: "sweep_at", dir: "desc" }, default_page_size: 25, page_size_options: [10, 25, 50] },
}, RateLimitMeasurementEntity);
