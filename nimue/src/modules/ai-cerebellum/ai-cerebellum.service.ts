/**
 * AiCerebellumService — `ai_cerebellum` domain service on `DomainService`.
 *
 * Core CRUD is generic; the entity-specific rule lives in the write hooks:
 * `name` is server-owned — never client-authored. It is the assistant's
 * display-name i18n key derived from `assistant_key`
 * (`app.smart.<assistant_key>.nimue.cerebellum_name`) and overwritten on every
 * write, so a stale or malicious client payload can never win.
 *
 * Migrated from the BE's `modules/ai-cerebellum`.
 */
import { DomainService, type EntityServiceConfig } from "@primebrick/dal-pg";
import { AiCerebellumEntity } from "../../domain/entities/ai_cerebellum_entity.js";
import type { AiCerebellumDetailDto } from "./dto.js";
import { AI_CEREBELLUM_DEFAULT_SORT } from "./list-config.js";
import { aiCerebellumMeta } from "./ai_cerebellum.meta.js";
import { entityActor } from "../../db/entity-repo.js";

type T = AiCerebellumDetailDto & Record<string, unknown>;

/** The canonical derivation — one rule, no exceptions. */
export function deriveCerebellumName(assistantKey: string): string {
  return `app.smart.${assistantKey}.nimue.cerebellum_name`;
}

export class AiCerebellumService extends DomainService<T> {
  constructor() {
    super({
      entity: AiCerebellumEntity,
      actor: entityActor,
      list: {
        meta: aiCerebellumMeta,
        defaultSort: AI_CEREBELLUM_DEFAULT_SORT,
      },
    });
  }

  /** Derivation hooks read through `this.svc` — must run post-resolution. */
  protected override buildConfig(): EntityServiceConfig<T> {
    return {
      ...super.buildConfig(),
      hooks: {
        beforeCreate: async (body) => {
          body.name = deriveCerebellumName(body.assistant_key as string);
          return body;
        },
        beforeUpdate: async (uuid, body) => {
          // Re-derive only when identity is in play: a plain tuning patch
          // leaves a value that is already canonical untouched. A patch
          // carrying assistant_key (or a bogus client-authored name) gets
          // the canonical overwrite — the client never owns this field.
          if (body.assistant_key !== undefined || body.name !== undefined) {
            const assistantKey =
              body.assistant_key !== undefined
                ? (body.assistant_key as string)
                : ((await this.svc.get(uuid)) as { assistant_key: string }).assistant_key;
            body.name = deriveCerebellumName(assistantKey);
          }
          return body;
        },
      },
    };
  }
}
