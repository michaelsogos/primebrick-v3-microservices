/**
 * Entity metadata for `generation_log` — the user-visible log page surface.
 */
import type { EntityMeta } from "@primebrick/sdk";
import { withColumnConstraints } from "@primebrick/dal-pg";
import { GenerationLogEntity } from "../../domain/entities/registry.js";

const UPDATED_DESC = { key: "updated_at", dir: "desc" as const };
const F = (c: string) => `blaise.entities.generation_log.fields.${c}`;

export const generationLogMeta: EntityMeta = withColumnConstraints({
  entity: "generation_log",
  translation_key: "generation_log",
  entities_ns: "blaise",
  uid: "uuid",
  display_field: "delivery_state",
  columns: [
    { key: "template_uuid", label_key: F("template_uuid"), type: "text", order: 10 },
    { key: "template_sha256", label_key: F("template_sha256"), type: "text", order: 20 },
    { key: "delivery_channel", label_key: F("delivery_channel"), type: "text", order: 30 },
    { key: "delivery_state", label_key: F("delivery_state"), type: "text", order: 40 },
    { key: "page_count", label_key: F("page_count"), type: "number", order: 50 },
    { key: "duration_ms", label_key: F("duration_ms"), type: "number", order: 60 },
    { key: "error", label_key: F("error"), type: "text", order: 70 },
  ],
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, GenerationLogEntity);
