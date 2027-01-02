/**
 * `role_mappings` entity metadata — the JSON returned by
 * `GET /api/v1/entities/role_mapping/meta`.
 *
 * Pure data, no logic. Canonical `EntityMeta` shape (see
 * `src/http/entity-meta.types.ts`).
 *
 * NOTE: `role_mappings` uses HARD DELETE only (no `deleted_at`/`deleted_by`
 * columns). Rationale: role deletion is irreversible by design — roles are
 * local-pure permission truth. Soft-deleting locally + restoring would create
 * IDP drift. Restore ops therefore appear as `enabled: false` in `actions`
 * (no restore routes are registered).
 */
import { withColumnConstraints } from "@primebrick/dal-pg";
import type { EntityMeta } from "../../http/entity-meta.types.js";
import { RoleMappingEntity } from "./role_mapping_entity.js";

export const roleMappingsMeta: EntityMeta = withColumnConstraints({
  entity: "role_mapping",
  translation_key: "role_mapping",
  uid: "uuid",
  display_field: "idp_role",
  columns: [
    { key: "idp_role", label_key: "system.entities.role_mapping.fields.idp_role", type: "text", format: "slug", order: 0, default_visible: true, sticky: true, hideable: false },
    // uuid stays declared only to override filterable (derived uid default is false)
    { key: "uuid", label_key: "system.common.fields.uuid", type: "text", order: -1, default_visible: false, sticky: true },
    { key: "idp_org", label_key: "system.entities.role_mapping.fields.idp_org", type: "text", order: 2, default_visible: true },
    { key: "label_key", label_key: "system.entities.role_mapping.fields.label_key", type: "text", format: "i18n_key", order: 3, default_visible: true },
    { key: "is_admin", label_key: "system.entities.role_mapping.fields.is_admin", type: "badge", order: 4, default_visible: true },
    { key: "permissions", label_key: "system.entities.role_mapping.fields.permissions", type: "text", order: 5, sortable: false, default_visible: true, json_schema: { type: "array", items: { type: "string", format: "dotted_glob" } } },
    { key: "last_synced_at", label_key: "system.entities.role_mapping.fields.last_synced_at", type: "datetime", order: 6, default_visible: false, audited: true },
  ],
  table: {
    default_view: "table",
    default_sort: { key: "idp_role", dir: "asc" },
    default_page_size: 25,
    page_size_options: [10, 25, 50, 100],
  },
}, RoleMappingEntity);
