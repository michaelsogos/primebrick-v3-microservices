/**
 * blaise-config — internal config reads through the code-authored door
 * (avalon bytepath precedent): svcFor(ConfigEntryEntity).find by key, never
 * env, never hardcoded. Runtime config lives in blaise.config_entries —
 * env policy doctrine.
 */
import { DomainService, Filter, field } from "@primebrick/dal-pg";
import { ConfigEntryEntity } from "../domain/entities/registry.js";
import { entityActor } from "../db/entity-repo.js";

export class BlaiseConfigService extends DomainService<ConfigEntryEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: ConfigEntryEntity,
      actor: entityActor,
      list: { searchableKeys: [], filterableKeys: new Set() },
    });
  }

  /** Read a config value; missing key returns null — callers decide whether
   *  absence is fatal (never invent a fallback value for infrastructure
   *  endpoints: a wrong guess is worse than a loud failure). */
  async configValue(key: string): Promise<string | null> {
    const row = await this.svc.find<{ value?: string }>(null, {
      filters: [Filter.fieldValue(field(ConfigEntryEntity, "key"), "=", key)],
      throwIfNotFound: false,
    });
    return (row as { value?: string } | null)?.value ?? null;
  }
}
