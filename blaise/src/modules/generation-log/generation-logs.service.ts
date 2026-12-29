/**
 * generation-logs.service — `generation_log` domain service on
 * `DomainService`. Transport-free; consumed by the entity router.
 */
import { DomainService, Filter, field } from "@primebrick/dal-pg";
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

  /** P9 open-tracking (ratifica utente 2026-12-28): records the FIRST owner
   *  landing through the tracked mail deep-link as the final delivery bubble.
   *  Owner-verified by construction — a forwarded link is worthless: the
   *  write lands only when the caller IS the row owner, and the first open
   *  wins forever (never overwritten). Returns the opened_at truth; null
   *  when the token matches nothing or the caller is not the owner —
   *  existence-hiding, never an oracle of which tokens exist. */
  async recordDocumentOpen(token: string, userUuid: string): Promise<{ opened_at: Date | null } | null> {
    const row = await this.svc.find<{
      uuid: string;
      owner_user_uuid?: string;
      opened_at?: Date | null;
      version: number | bigint;
    }>(null, {
      filters: [Filter.fieldValue(field(GenerationLogEntity, "tracking_token"), "=", token)],
      throwIfNotFound: false,
    });
    if (!row || row.owner_user_uuid !== userUuid) return null;
    if (row.opened_at) return { opened_at: row.opened_at };
    const openedAt = new Date();
    await this.svc.update(row.uuid, { version: row.version, opened_at: openedAt } as never);
    return { opened_at: openedAt };
  }
}
