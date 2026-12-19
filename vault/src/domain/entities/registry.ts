/**
 * Register every @Entity class so database patch tooling can scan them
 * (`db:meta:compare`, `db:check`, `partitionMaintenance`, dbPatches).
 */
import "reflect-metadata";

import { ConfigEntryEntity } from "./config_entry_entity.js";
import { UserKeyEntity } from "./user_key_entity.js";
import { PasskeyEnvelopeEntity } from "./passkey_envelope_entity.js";
import { VaultEntryEntity } from "./vault_entry_entity.js";

export const ENTITY_REGISTRY = [
  ConfigEntryEntity,
  UserKeyEntity,
  PasskeyEnvelopeEntity,
  VaultEntryEntity,
] as const;

export { ConfigEntryEntity, UserKeyEntity, PasskeyEnvelopeEntity, VaultEntryEntity };
