/**
 * RateLimitRecommendationsService — `rate_limit_recommendation` domain service
 * on DomainService. The measurement system job writes the sparse insight rows
 * here — the write rides the governed entity path so the automatic entity
 * event fires on create (the herald mail-path trigger, quarantine precedent).
 */
import { DomainService } from "@primebrick/dal-pg";
import { Project, Sort, field } from "@primebrick/dal-pg";
import { RateLimitRecommendationEntity } from "../../domain/entities/rate_limit_recommendation_entity.js";
import { entityActor } from "../../db/entity-repo.js";
import { rateLimitRecommendationMeta } from "./rate-limit-recommendation.meta.js";

export class RateLimitRecommendationsService extends DomainService<RateLimitRecommendationEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: RateLimitRecommendationEntity,
      actor: entityActor,
      list: {
        meta: rateLimitRecommendationMeta,
        defaultSort: { key: "created_at", dir: "desc" },
      },
    });
  }

  /**
   * The latest recommendation row — the state-comparison input of the
   * anti-spam doctrine (a new row exists only on verdict state change or
   * heartbeat cadence). Rides the DAL DSL, one row, newest first.
   */
  async latestRow(): Promise<{ verdict: string; created_at: Date } | undefined> {
    const row = await this.svc.find<Record<string, unknown>>(
      [
        Project.field(field(RateLimitRecommendationEntity, "verdict" as never)),
        Project.field(field(RateLimitRecommendationEntity, "created_at" as never)),
      ],
      {
        sorting: [Sort.by(field(RateLimitRecommendationEntity, "created_at" as never), "DESC")],
        throwIfNotFound: false,
      },
    );
    if (!row) return undefined;
    return {
      verdict: String(row.verdict),
      created_at: row.created_at instanceof Date ? row.created_at : new Date(String(row.created_at)),
    };
  }
}
