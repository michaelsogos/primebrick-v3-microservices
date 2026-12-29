/**
 * RateLimitMeasurementsService — `rate_limit_measurement` domain service on
 * DomainService. Owns every read/write of bedivere.rate_limit_measurements:
 * the measurement system job writes here, the operator console reads pass
 * through here — never ad-hoc repositories. SecurityAnomaliesService precedent.
 */
import { DomainService } from "@primebrick/dal-pg";
import { Filter, Project, Sort, field } from "@primebrick/dal-pg";
import { RateLimitMeasurementEntity } from "../../domain/entities/rate_limit_measurement_entity.js";
import { entityActor } from "../../db/entity-repo.js";
import { rateLimitMeasurementMeta } from "./rate-limit-measurement.meta.js";

export interface MeasurementSeriesRow {
  sweep_at: Date;
  max_count: number;
  over_threshold_keys: number;
  near_threshold_keys: number;
  over_threshold_refs: unknown;
  canonical_points: number;
}

export class RateLimitMeasurementsService extends DomainService<RateLimitMeasurementEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: RateLimitMeasurementEntity,
      actor: entityActor,
      list: {
        meta: rateLimitMeasurementMeta,
        defaultSort: { key: "sweep_at", dir: "desc" },
      },
    });
  }

  /**
   * The trailing-window measurement series the verdict evaluation reads —
   * every sweep row since windowStart, oldest first. Rides the DAL DSL like
   * the auth-events precedent (listFailureSignalsInWindow): no page-size cap
   * truncation, every value a bound parameter. The in-window volume is
   * mechanically bounded by the sweep cadence (~1440 rows/day at 1m).
   */
  async listSeriesInWindow(windowStart: Date): Promise<MeasurementSeriesRow[]> {
    const rows = await this.svc.query<Record<string, unknown>>(
      [
        Project.field(field(RateLimitMeasurementEntity, "sweep_at" as never)),
        Project.field(field(RateLimitMeasurementEntity, "max_count" as never)),
        Project.field(field(RateLimitMeasurementEntity, "over_threshold_keys" as never)),
        Project.field(field(RateLimitMeasurementEntity, "near_threshold_keys" as never)),
        Project.field(field(RateLimitMeasurementEntity, "over_threshold_refs" as never)),
        Project.field(field(RateLimitMeasurementEntity, "canonical_points" as never)),
      ],
      {
        filters: [Filter.fieldValue(field(RateLimitMeasurementEntity, "sweep_at" as never), ">=", windowStart)],
        sorting: [Sort.by(field(RateLimitMeasurementEntity, "sweep_at" as never), "ASC")],
      },
    );
    return rows.map((row) => ({
      sweep_at: row.sweep_at instanceof Date ? row.sweep_at : new Date(String(row.sweep_at)),
      max_count: Number(row.max_count),
      over_threshold_keys: Number(row.over_threshold_keys),
      near_threshold_keys: Number(row.near_threshold_keys),
      over_threshold_refs: row.over_threshold_refs,
      canonical_points: Number(row.canonical_points),
    }));
  }
}
