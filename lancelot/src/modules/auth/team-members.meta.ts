/**
 * `team_member` entity metadata — the JSON returned by
 * `GET /api/v1/entities/team_member/meta`. Pure data, no logic.
 */
import { withColumnConstraints } from "@primebrick/dal-pg";
import type { EntityMeta } from "../../http/entity-meta.types.js";
import { TeamMemberEntity } from "./team_member_entity.js";

export const teamMemberMeta: EntityMeta = withColumnConstraints({
  entity: "team_member",
  translation_key: "team_member",
  uid: "uuid",
  display_field: "user_profile_uuid",
  columns: [
    { key: "uuid", label_key: "system.common.fields.uuid", type: "text", order: -1, default_visible: false, sticky: true },
    { key: "team_uuid", label_key: "system.entities.team_member.fields.team_uuid", type: "text", order: 0, default_visible: true },
    { key: "user_profile_uuid", label_key: "system.entities.team_member.fields.user_profile_uuid", type: "text", order: 1, default_visible: true },
  ],
  table: {
    default_view: "table",
    default_sort: { key: "created_at", dir: "desc" },
    default_page_size: 25,
    page_size_options: [10, 25, 50, 100],
  },
}, TeamMemberEntity);
