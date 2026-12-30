/**
 * `machine_profiles` entity metadata — the JSON returned by
 * `GET /api/v1/entities/machine_profile/meta` (R3 iam-lane).
 *
 * Pure data, canonical `EntityMeta` shape. The registry surface is the
 * operator's window on the machine fleet: name, the strong-credential
 * binding, the active/revoked truth, expiry. Secret material is NEVER a
 * column — static_key_prefix is the display-only recognition fragment.
 */
import { withColumnConstraints } from "@primebrick/dal-pg";
import type { EntityMeta } from "../../http/entity-meta.types.js";
import { MachineProfileEntity } from "./machine_profile_entity.js";

export const machineProfileMeta: EntityMeta = withColumnConstraints({
  entity: "machine_profile",
  translation_key: "machine_profile",
  uid: "uuid",
  display_field: "name",
  columns: [
    { key: "name", label_key: "system.entities.machine_profile.fields.name", type: "text", order: 0, default_visible: true, sticky: true, hideable: false },
    { key: "uuid", label_key: "system.common.fields.uuid", type: "text", order: -1, default_visible: false, sticky: true },
    { key: "description", label_key: "system.entities.machine_profile.fields.description", type: "text", order: 1, default_visible: true },
    { key: "hydra_client_id", label_key: "system.entities.machine_profile.fields.hydra_client_id", type: "text", order: 2, default_visible: true, immutable: true },
    { key: "static_key_prefix", label_key: "system.entities.machine_profile.fields.static_key_prefix", type: "text", order: 3, default_visible: true, immutable: true },
    { key: "is_active", label_key: "system.entities.machine_profile.fields.is_active", type: "boolean", order: 4, default_visible: true },
    { key: "is_system", label_key: "system.entities.machine_profile.fields.is_system", type: "boolean", order: 5, default_visible: false, immutable: true },
    { key: "expires_at", label_key: "system.entities.machine_profile.fields.expires_at", type: "datetime", order: 6, default_visible: true },
  ],
}, MachineProfileEntity);
