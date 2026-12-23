/**
 * Entity metadata for `generation_request` — the persistent generation
 * queue surface.
 */
import type { EntityMeta } from "@primebrick/sdk";
import { withColumnConstraints } from "@primebrick/dal-pg";
import { GenerationRequestEntity } from "../../domain/entities/registry.js";

const UPDATED_DESC = { key: "updated_at", dir: "desc" as const };
const F = (c: string) => `blaise.entities.generation_request.fields.${c}`;

export const generationRequestMeta: EntityMeta = withColumnConstraints({
  entity: "generation_request",
  translation_key: "generation_request",
  entities_ns: "blaise",
  uid: "uuid",
  display_field: "status",
  columns: [
    { key: "status", label_key: F("status"), type: "text", order: 10 },
    { key: "template_uuid", label_key: F("template_uuid"), type: "text", order: 20 },
    { key: "requester_user_uuid", label_key: F("requester_user_uuid"), type: "text", order: 30 },
    { key: "attempts", label_key: F("attempts"), type: "number", order: 40 },
    { key: "error", label_key: F("error"), type: "text", order: 50 },
    { key: "finished_at", label_key: F("finished_at"), type: "datetime", order: 60 },
  ],
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, GenerationRequestEntity);
