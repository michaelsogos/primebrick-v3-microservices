/**
 * SecurityAnomalyEntity — bedivere.security_anomalies: the anomaly taxonomy
 * as a living table (arch-security-detection-alerting-breach-response, design
 * ratified R-D8/R-D10 2026-12-23). Precedent: avalon quarantine_case —
 * denormalized dimensional snapshot, NEVER PII payloads: evidence carries
 * queryable references (auth_events uuids, export refs) and dimensional
 * non-PII facts (counts, time windows, route patterns) — the drill-down
 * stays runtime-federated by doctrine.
 *
 * anomaly_type is a closed TypeScript union in code (ANOMALY_TYPES below),
 * never a db CHECK constraint: extension means adding a union member +
 * redeploy, never a schema redesign. Seed types ratified: MASS_EXPORT,
 * CREDENTIAL_SPRAYING, BRUTEFORCE_DISTRIBUTED, SCRAPING_CADENCE,
 * RATE_LIMIT_DEGRADED, DATA_BREACH (breach-assessment outcome class —
 * the machine detects MASS_EXPORT, DATA_BREACH is the confirmed-verdict
 * class of the breach workflow).
 *
 * Workflow state is NOT here by ratified design: PRESO IN CARICO / NON
 * APPLICABILE / RISOLTO belong to the conformity surface — this plane
 * produces, conformity governs.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

export const ANOMALY_TYPES = [
  "MASS_EXPORT",
  "CREDENTIAL_SPRAYING",
  "BRUTEFORCE_DISTRIBUTED",
  "SCRAPING_CADENCE",
  "RATE_LIMIT_DEGRADED",
  "DATA_BREACH",
  "MFA_RESET_BY_ADMIN",
  // Data-protection scan-engine family (M-DP.4, compliance lane) — ONE type
  // for the family: no consumer needs per-type dispatch (the resolve-verify
  // hook is uniform, severity is engine-computed at emission, the conformity
  // section is one). The precision lives in the structured payload: subject
  // carries `<service>.<entity>.<column>#<dp_type>`, evidence the typed
  // facts — "never generic sensitive field" is satisfied through the
  // finding's content, never through union cardinality.
  "UNPROTECTED_SENSITIVE_DATA",
] as const;
export type AnomalyType = (typeof ANOMALY_TYPES)[number];

export const ANOMALY_SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
export type AnomalySeverity = (typeof ANOMALY_SEVERITIES)[number];

@Entity("security_anomalies", "bedivere")
@AuditTrail()
export class SecurityAnomalyEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  /** Closed-vocabulary discriminator — ANOMALY_TYPES in code, enforced at
   *  the route boundary via zod enum, never at the db layer. */
  @Column({ length: 40, nullable: false })
  anomaly_type!: string;

  /** Error-plane aligned scale (rpc-router severity vocabulary). */
  @Column({ length: 10, nullable: false })
  severity!: string;

  /** Queryable references + dimensional non-PII snapshot: counts, windows,
   *  route patterns, auth_events uuids — never user data copies. */
  @Column({ pgType: "jsonb", nullable: false, defaultSql: "'{}'::jsonb" })
  evidence!: Record<string, unknown>;

  /** Actor dimension when known — uuid string or machine identity. */
  @Column({ nullable: true })
  actor?: string;

  /** Source ip dimension (inet-width varchar covers IPv6). */
  @Column({ length: 45, nullable: true })
  ip?: string;

  /** Subject dimension — the targeted account/resource when distinct from actor. */
  @Column({ nullable: true })
  subject?: string;

  /** Detecting/originating service code (the chokepoint's home brick). */
  @Column({ length: 40, nullable: true })
  service_code?: string;

  /** Detection instant — the fact time, distinct from row creation. */
  @Column({ jsType: "instant", nullable: false })
  detected_at!: Date;
}
