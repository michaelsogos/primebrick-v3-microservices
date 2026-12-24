/**
 * Register every @Entity class so database patch tooling can scan them
 * (`db:meta:compare`, `db:check`, `partitionMaintenance`, dbPatches).
 */
import "reflect-metadata";

import { ConfigEntryEntity } from "./config_entry_entity.js";
import { DocumentTemplateEntity } from "./document_template_entity.js";
import { GenerationRequestEntity } from "./generation_request_entity.js";
import { GenerationLogEntity } from "./generation_log_entity.js";

export const ENTITY_REGISTRY = [
  ConfigEntryEntity,
  DocumentTemplateEntity,
  GenerationRequestEntity,
  GenerationLogEntity,
] as const;

export { ConfigEntryEntity, DocumentTemplateEntity, GenerationRequestEntity, GenerationLogEntity };
