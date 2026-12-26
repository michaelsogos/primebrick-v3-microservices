/**
 * Register every @Entity class so database patch tooling can scan them
 * (`db:meta:compare`, `db:check`, `partitionMaintenance`, dbPatches).
 */
import "reflect-metadata";

import { ConfigEntryEntity } from "./config_entry_entity.js";
import { SecurityAnomalyEntity } from "./security_anomaly_entity.js";

export const ENTITY_REGISTRY = [
  ConfigEntryEntity,
  SecurityAnomalyEntity,
] as const;

export { ConfigEntryEntity, SecurityAnomalyEntity };
