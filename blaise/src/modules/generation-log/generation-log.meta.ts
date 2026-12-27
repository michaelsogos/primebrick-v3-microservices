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
    { key: "status", label_key: F("status"), type: "text", order: 5 },
    { key: "template_uuid", label_key: F("template_uuid"), type: "text", order: 10 },
    { key: "template_sha256", label_key: F("template_sha256"), type: "text", order: 20 },
    { key: "delivery_channel", label_key: F("delivery_channel"), type: "text", order: 30 },
    { key: "delivery_state", label_key: F("delivery_state"), type: "text", order: 40 },
    { key: "page_count", label_key: F("page_count"), type: "number", order: 50 },
    { key: "duration_ms", label_key: F("duration_ms"), type: "number", order: 60 },
    { key: "error", label_key: F("error"), type: "text", order: 70 },
    // Explorer deep-link cell (ratifica 2026-12-24): the click lands in the
    // personal files explorer focused on the delivered document — the SAME
    // surface the notification mail links to. `ref.entity: "file"` is the
    // registered non-entity drill target (service_registry precedent): the FE
    // host owns the explorer route construction — never a hardcoded URL in
    // the served meta. The cell value IS the drill key (the explorer path).
    { key: "file_path", label_key: F("file_path"), type: "ref", order: 80, ref: { entity: "file" } },
  ],
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, GenerationLogEntity);
