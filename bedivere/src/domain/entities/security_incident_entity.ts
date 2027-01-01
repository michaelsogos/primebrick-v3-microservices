/**
 * SecurityIncidentEntity — bedivere.security_incidents: the GDPR breach-
 * response workflow object (arch-security-detection-alerting-breach-response
 * task 7, ratifica utente 2026-12-23 "dobbiamo farlo e capire come").
 *
 * LEGAL SEMANTICS — this row is a legal-instrument surface, never a log:
 *
 *   - awareness_at is the Art. 33 clock start: the regulation counts 72
 *     hours from when the controller BECOMES AWARE of the breach — never
 *     from detection time, never from row creation. The operator declares
 *     it at open; the machine never invents it.
 *
 *   - authority_deadline = awareness_at + 72h, computed ONCE at write time
 *     by the open action and never mutated — the deadline is arithmetic
 *     truth, not a convention an operator can edit away.
 *
 *   - The state machine is the GDPR lifecycle, guarded at the action
 *     boundary (security_incident_transition): OPEN → ASSESSING →
 *     CONFIRMED_BREACH | NOT_A_BREACH → AUTHORITY_NOTIFIED →
 *     SUBJECTS_NOTIFIED → CLOSED, with the terminal shortcuts the
 *     regulation admits (NOT_A_BREACH → CLOSED; CONFIRMED_BREACH → CLOSED
 *     only when data-subject communication is not required). Illegal
 *     transitions are rejected loudly — the row never corrupts.
 *
 *   - source_anomaly_uuid links the detection that raised awareness (a
 *     MASS_EXPORT detection is the canonical machine source) — NULLABLE,
 *     because awareness can arrive from outside the platform entirely
 *     (a reporter, a customer, the authority itself). Queryable evidence,
 *     never a FK — cross-references stay runtime-federated by doctrine.
 *
 *   - NEVER PII payloads: affected_records_estimate is a COUNT, the
 *     affected-data drill-down stays in the audit planes where the
 *     evidence lives (same posture as security_anomaly, ratified R-D8).
 *
 * Workflow states vocabulary is CODE-side closed union, never a db CHECK:
 * extension means adding a union member + redeploy, never schema redesign.
 * The audit chain is free by construction (@AuditTrail — ratifica
 * 2026-12-23 "audit trail ovunque").
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

export const INCIDENT_STATES = [
  "OPEN",
  "ASSESSING",
  "CONFIRMED_BREACH",
  "NOT_A_BREACH",
  "AUTHORITY_NOTIFIED",
  "SUBJECTS_NOTIFIED",
  "CLOSED",
] as const;
export type IncidentState = (typeof INCIDENT_STATES)[number];

/** The legal transition graph — every key is a source state, every value
 *  the states it may reach. Transitions not listed here do not exist in
 *  the regulation's lifecycle and are rejected at the action boundary. */
export const INCIDENT_TRANSITIONS: Readonly<Record<IncidentState, readonly IncidentState[]>> = {
  OPEN: ["ASSESSING"],
  ASSESSING: ["CONFIRMED_BREACH", "NOT_A_BREACH"],
  CONFIRMED_BREACH: ["AUTHORITY_NOTIFIED", "CLOSED"],
  NOT_A_BREACH: ["CLOSED"],
  AUTHORITY_NOTIFIED: ["SUBJECTS_NOTIFIED", "CLOSED"],
  SUBJECTS_NOTIFIED: ["CLOSED"],
  CLOSED: [],
};

@Entity("security_incidents", "bedivere")
@AuditTrail()
export class SecurityIncidentEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  /** Closed-vocabulary lifecycle state — INCIDENT_STATES in code, enforced
   *  at the action boundary, never at the db layer. */
  @Column({ length: 30, nullable: false })
  state!: string;

  /** Human-authored title — the operator's own words for the incident. */
  @Column({ length: 200, nullable: false })
  title!: string;

  /** Human-authored description — nullable, never machine-generated. */
  @Column({ pgType: "text", nullable: true })
  description?: string;

  /** The detection that raised awareness, when machine-sourced — queryable
   *  evidence reference, never a FK. Nullable: awareness can be external. */
  @Column({ pgType: "uuid", nullable: true })
  source_anomaly_uuid?: string;

  /** The legal awareness instant — Art. 33 counts from HERE. */
  @Column({ jsType: "instant", nullable: false })
  awareness_at!: Date;

  /** awareness_at + 72h — computed at open, immutable legal arithmetic. */
  @Column({ jsType: "instant", nullable: false })
  authority_deadline!: Date;

  /** Estimated count of affected records — a NUMBER, never the records. */
  @Column({ pgType: "bigint", nullable: true })
  affected_records_estimate?: bigint;

  /** Assessment outcome: whether data-subject communication (Art. 34) is
   *  required — null until assessed. */
  @Column({ pgType: "boolean", nullable: true })
  subjects_required?: boolean;

  /** Transition stamps — written by the transition action, never editable. */
  @Column({ jsType: "instant", nullable: true })
  confirmed_at?: Date;

  @Column({ jsType: "instant", nullable: true })
  authority_notified_at?: Date;

  @Column({ jsType: "instant", nullable: true })
  subjects_notified_at?: Date;

  @Column({ jsType: "instant", nullable: true })
  closed_at?: Date;
}
