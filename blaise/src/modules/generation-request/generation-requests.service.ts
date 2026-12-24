/**
 * generation-requests.service — `generation_request` domain service on
 * `DomainService`. Transport-free; consumed by the entity router.
 */
import { DomainService } from "@primebrick/dal-pg";
import { entityActor } from "../../db/entity-repo.js";
import { GenerationRequestEntity } from "../../domain/entities/registry.js";
import { generationRequestMeta } from "./generation-request.meta.js";

export class GenerationRequestsService extends DomainService<GenerationRequestEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: GenerationRequestEntity,
      actor: entityActor,
      list: {
        meta: generationRequestMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}
