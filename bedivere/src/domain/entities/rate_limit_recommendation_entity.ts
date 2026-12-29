/**
 * RateLimitRecommendationEntity — bedivere.rate_limit_recommendations: the
 * insight rows of the continuous measurement machinery (arch-security-detection-
 * alerting-breach-response, frame canonico — "alla fine la RECOMMENDATION per
 * l'utente: queste soglie sono troppo lasche / troppo strette, ecco l'evidenza
 * e il suggerimento").
 *
 * Sparse rows, never one per sweep: a row is created ONLY on verdict state
 * change versus the latest row, or on heartbeat digest cadence (config
 * security_rate_limit_recommendation_heartbeat_hours) — anti-spam by
 * construction, same doctrine as the anomaly dedup cooldown.
 *
 * The verdict is EVIDENCE + SUGGESTION, never a decision (piano :2497 doctrine:
 * "la ri-decisione e' surfaced all'utente — mai decisa dalla machinery"). The
 * closed vocabulary lives in code, extension by addition never redesign —
 * same ratified shape as ANOMALY_TYPES.
 *
 * Machine-written ONLY — read-only entity exposure, compliance_artifact
 * precedent. The automatic entity event on create is the mail-path trigger:
 * herald product-default rule on `events.bedivere.rate_limit_recommendation.>`
 * filtered to action=create — the quarantine_case precedent verbatim.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

export const RECOMMENDATION_VERDICTS = [
  "validated",
  "too_tight",
  "too_loose",
  "insufficient_evidence",
] as const;
export type RecommendationVerdict = (typeof RECOMMENDATION_VERDICTS)[number];

@Entity("rate_limit_recommendations", "bedivere")
@AuditTrail()
export class RateLimitRecommendationEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  /** Closed-vocabulary verdict — RECOMMENDATION_VERDICTS in code, enforced
   *  at the write boundary in the producing job, never a db CHECK. */
  @Column({ length: 30, nullable: false })
  verdict!: string;

  /** Evidence window evaluated — the trailing measurement series span. */
  @Column({ jsType: "instant", nullable: false })
  period_start!: Date;

  @Column({ jsType: "instant", nullable: false })
  period_end!: Date;

  /** The numbers behind the verdict: sweeps count, max consumption observed,
   *  over-threshold observations with shape descriptors, percentiles, margin
   *  factor applied — everything the human needs to override the machinery's
   *  reading, per the evidence-not-decision doctrine. */
  @Column({ pgType: "jsonb", nullable: false, defaultSql: "'{}'::jsonb" })
  evidence!: Record<string, unknown>;

  /** The human-readable Italian recommendation — "queste soglie sono troppo
   *  lasche / troppo strette, ecco l'evidenza e il suggerimento" — written for
   *  the admin audience, facts and suggestion, zero wire jargon. */
  @Column({ pgType: "text", nullable: false })
  recommendation_text!: string;

  /** Canonical config snapshot the verdict evaluates — read live from
   *  system.config_entries at evaluation time. */
  @Column({ pgType: "int4", nullable: false })
  canonical_points!: number;

  @Column({ pgType: "int4", nullable: false })
  canonical_duration_sec!: number;

  /** Creation reason — state_change vs heartbeat: the audit trail of WHY
   *  this row exists, visible in the console. */
  @Column({ length: 20, nullable: false })
  creation_reason!: string;
}
