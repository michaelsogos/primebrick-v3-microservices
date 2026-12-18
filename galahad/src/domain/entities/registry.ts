/**
 * Register every @Entity class so database patch tooling can scan them
 * (`db:meta:compare`, `db:check`, `partitionMaintenance`, dbPatches).
 * KMS is a thin custody service: the only entity is the platform-standard
 * config_entries backing the boot ConfigLoader. Zero domain entities.
 */
import "reflect-metadata";

import { ConfigEntryEntity } from "./config_entry_entity.js";

export const ENTITY_REGISTRY = [
  ConfigEntryEntity,
] as const;

export { ConfigEntryEntity };
