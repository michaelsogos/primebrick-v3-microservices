/**
 * RateLimitMeasurementEntity — bedivere.rate_limit_measurements: the continuous
 * rate-limit measurement series (arch-security-detection-alerting-breach-response,
 * frame canonico :321-326 — "il deliverable e' la MACHINERY, mai la taratura").
 *
 * One row per measurement sweep of the `bedivere.rate_limit_measurement` system
 * job: the append-only data series the recommendation engine reads. Machine-written
 * ONLY — the read-only entity exposure follows the compliance_artifact precedent:
 * no human write path exists, therefore no write grant exists.
 *
 * Evidence doctrine: over_threshold_refs carries user uuid REFERENCES (queryable
 * drill-down), never user data copies — same ratified shape as security_anomaly
 * evidence. The counts are dimensional facts, never payloads.
 *
 * Honest-measurement contract (declared in the plan, TASK 26 census): the sweep
 * samples live redis fixed-window counters at cadence — max_count is a LOWER
 * BOUND of true window-final consumption (windows expiring between sweeps are
 * invisible, in-progress windows are seen mid-growth). At seed cadence 60s vs
 * window 300s the coverage is ~5 samples per window — the bias is small and
 * always conservative, never inflating.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("rate_limit_measurements", "bedivere")
@AuditTrail()
export class RateLimitMeasurementEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  /** Sweep instant — the observation time, distinct from row creation. */
  @Column({ jsType: "instant", nullable: false })
  sweep_at!: Date;

  /** Traffic class measured — closed vocabulary mirrors the sdk TrafficClass
   *  union; v1 measures `authed` only (frame canonico: mondi separati — the
   *  auth-public world is separate calibration territory). */
  @Column({ length: 20, nullable: false })
  traffic_class!: string;

  /** Bucket keys alive at sweep time. */
  @Column({ pgType: "int4", nullable: false })
  active_keys!: number;

  /** Highest consumption observed on any key this sweep — lower bound of the
   *  densest real usage, per the honest-measurement contract. */
  @Column({ pgType: "int4", nullable: false })
  max_count!: number;

  /** Keys whose count exceeded the canonical threshold at sweep time — in
   *  shadow mode these are the would-have-been-blocked observations. */
  @Column({ pgType: "int4", nullable: false })
  over_threshold_keys!: number;

  /** Keys in the 80-100% band of the canonical threshold — the near-wall
   *  population the too_loose/validated margin reading cares about. */
  @Column({ pgType: "int4", nullable: false })
  near_threshold_keys!: number;

  /** User uuid references of over-threshold keys, capped — queryable
   *  drill-down for the operator, never user data copies. */
  @Column({ pgType: "jsonb", nullable: false, defaultSql: "'[]'::jsonb" })
  over_threshold_refs!: unknown[];

  /** Consumption histogram of the sweep — bucket counts by threshold fraction
   *  {le_25pct, le_50pct, le_80pct, le_100pct, over}: the distribution evidence
   *  the trade-off reading needs, computed per-key at sweep time. */
  @Column({ pgType: "jsonb", nullable: false, defaultSql: "'{}'::jsonb" })
  count_distribution!: Record<string, number>;

  /** Canonical config snapshot at sweep time — the measurement must always
   *  carry WHICH config it measured against: the flotta-applied truth read
   *  fresh from system.config_entries at every sweep, never a constant. */
  @Column({ pgType: "int4", nullable: false })
  canonical_points!: number;

  @Column({ pgType: "int4", nullable: false })
  canonical_duration_sec!: number;
}
