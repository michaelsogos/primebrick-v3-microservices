/**
 * generation-logs.service — `generation_log` domain service on
 * `DomainService`. Transport-free; consumed by the entity router.
 */
import { DomainService } from "@primebrick/dal-pg";
import { entityActor } from "../../db/entity-repo.js";
import { GenerationLogEntity } from "../../domain/entities/registry.js";
import { generationLogMeta } from "./generation-log.meta.js";

export class GenerationLogsService extends DomainService<GenerationLogEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: GenerationLogEntity,
      actor: entityActor,
      list: {
        meta: generationLogMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}
