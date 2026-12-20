/**
 * `team` entity metadata — the JSON returned by
 * `GET /api/v1/entities/team/meta`. Pure data, no logic (canonical
 * `EntityMeta` shape — see `src/http/entity-meta.types.ts`).
 */
import { withColumnConstraints } from "@primebrick/dal-pg";
import type { EntityMeta } from "../../http/entity-meta.types.js";
import { TeamEntity } from "./team_entity.js";

export const teamMeta: EntityMeta = withColumnConstraints({
  entity: "team",
  translation_key: "team",
  uid: "uuid",
  display_field: "name",
  columns: [
    { key: "name", label_key: "system.entities.team.fields.name", type: "text", order: 0, default_visible: true, sticky: true, hideable: false },
    { key: "uuid", label_key: "system.common.fields.uuid", type: "text", order: -1, default_visible: false, sticky: true },
    { key: "code", label_key: "system.entities.team.fields.code", type: "text", order: 1, default_visible: true },
    { key: "org_uuid", label_key: "system.entities.team.fields.org_uuid", type: "text", order: 2, default_visible: false },
    { key: "description", label_key: "system.entities.team.fields.description", type: "text", order: 3, default_visible: true },
  ],
  table: {
    default_view: "table",
    default_sort: { key: "created_at", dir: "desc" },
    default_page_size: 25,
    page_size_options: [10, 25, 50, 100],
  },
}, TeamEntity);
