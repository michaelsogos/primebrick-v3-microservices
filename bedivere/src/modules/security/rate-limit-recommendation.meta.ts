/**
 * Entity metadata for rate_limit_recommendation — returned by
 * GET /api/v1/entities/rate_limit_recommendation/meta. Pure data, no logic.
 */
import type { EntityMeta } from "@primebrick/sdk";
import { withColumnConstraints } from "@primebrick/dal-pg";
import { RateLimitRecommendationEntity } from "../../domain/entities/rate_limit_recommendation_entity.js";

const F = (c: string) => `bedivere.entities.rate_limit_recommendation.fields.${c}`;

export const rateLimitRecommendationMeta: EntityMeta = withColumnConstraints({
  entity: "rate_limit_recommendation",
  translation_key: "rate_limit_recommendation",
  entities_ns: "bedivere",
  uid: "uuid",
  display_field: "verdict",
  columns: [
    { key: "verdict", label_key: F("verdict"), type: "text", order: 10 },
    { key: "period_start", label_key: F("period_start"), type: "datetime", order: 20 },
    { key: "period_end", label_key: F("period_end"), type: "datetime", order: 30 },
    { key: "recommendation_text", label_key: F("recommendation_text"), type: "text", order: 40 },
    { key: "canonical_points", label_key: F("canonical_points"), type: "number", order: 50 },
    { key: "canonical_duration_sec", label_key: F("canonical_duration_sec"), type: "number", order: 60 },
    { key: "creation_reason", label_key: F("creation_reason"), type: "text", order: 70 },
  ],
  navigation: { group_path: ["security"] },
  table: { default_view: "table", default_sort: { key: "created_at", dir: "desc" }, default_page_size: 25, page_size_options: [10, 25, 50] },
}, RateLimitRecommendationEntity);
