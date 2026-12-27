/**
 * generation-logs.service — `generation_log` domain service on
 * `DomainService`. Transport-free; consumed by the entity router.
 */
import { DomainService } from "@primebrick/dal-pg";
import { entityActor, entityPermissions } from "../../db/entity-repo.js";
import { GenerationLogEntity } from "../../domain/entities/registry.js";
import { generationLogMeta } from "./generation-log.meta.js";

export class GenerationLogsService extends DomainService<GenerationLogEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: GenerationLogEntity,
      actor: entityActor,
      permissions: entityPermissions,
      // ONLY_MINE (ratifica utente 2026-12-24): the generation log IS the
      // user's processing-request surface — every op reaches only rows whose
      // owner is the actor, unless the actor holds the escalation grant
      // (`blaise.generation_log.{op}` — admin/support). created_by is NEVER
      // the ownership field here: the writer is the machine, the owner is
      // who the generation was requested FOR.
      ownership: { field: "owner_user_uuid", scope: "blaise.generation_log" },
      list: {
        meta: generationLogMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}
