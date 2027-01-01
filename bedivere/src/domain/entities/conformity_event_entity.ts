/**
 * ConformityEventEntity — bedivere.conformity_events: the register of human
 * work on everything that is out of place (arch-conformity-center DESIGN TIC
 * DEFINITIVO 2027-01-01, ratifica utente D1 — registro unico polimorfo).
 *
 * SEMANTICS — this row is the operator's decision surface, never a copy of
 * the fact it governs:
 *
 *   - ABSENCE of a row means the subject is NEW/UNTRIAGED. The row is born
 *     at the first human decision — the register measures human work, never
 *     machine noise. Detection planes produce facts; this plane governs
 *     them (same boundary ratified for security_anomaly 2026-12-23).
 *
 *   - subject_type + subject_uuid point at the governed fact across ANY
 *     plane (an anomaly today; quarantine cases, scan findings, key
 *     rotations, DR tests, document deliveries tomorrow — closed vocabulary
 *     extensible by addition, never redesign). Never a FK: cross-references
 *     stay runtime-federated by doctrine.
 *
 *   - subject_label is a human-readable descriptor SNAPSHOT copied at
 *     decision time — the register row stays readable even when the subject
 *     row ages out of its own plane (retention, purge).
 *
 *   - One row per subject (unique partial index on non-deleted rows): the
 *     history of decisions lives in the audit chain, free by construction
 *     (@AuditTrail — ratifica 2026-12-23 "audit trail ovunque").
 *
 *   - The write surface is ACTIONS-ONLY by construction: state transitions
 *     are the governed lifecycle (take_charge / mark_not_applicable /
 *     mark_resolved / reopen) — a raw CRUD write would bypass the machine.
 *
 * States vocabulary is CODE-side closed union, never a db CHECK: extension
 * means adding a union member + redeploy, never schema redesign.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, Unique, UniqueIndex, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

export const CONFORMITY_EVENT_STATES = ["preso_in_carico", "non_applicabile", "risolto"] as const;
export type ConformityEventState = (typeof CONFORMITY_EVENT_STATES)[number];

/** The subject planes the register can govern — closed vocabulary,
 *  extensible by addition when a new control family lands. */
export const CONFORMITY_SUBJECT_TYPES = [
  "anomaly",
  "quarantine_case",
  "scan_finding",
  "key_rotation",
  "dr_test",
  "document_delivery",
] as const;
export type ConformitySubjectType = (typeof CONFORMITY_SUBJECT_TYPES)[number];

/** The lifecycle graph — every key a source state, every value the states
 *  it may reach. Birth transitions (null-row birth) are handled by the
 *  actions themselves: take_charge and mark_not_applicable CREATE the row;
 *  the graph governs what happens after birth. */
export const CONFORMITY_EVENT_TRANSITIONS: Readonly<Record<ConformityEventState, readonly ConformityEventState[]>> = {
  preso_in_carico: ["risolto", "non_applicabile"],
  risolto: ["preso_in_carico"],
  non_applicabile: ["preso_in_carico"],
};

@Entity("conformity_events", "bedivere")
@AuditTrail()
@UniqueIndex({ name: "conformity_events_subject_uq" })
export class ConformityEventEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  /** The governed plane — CONFORMITY_SUBJECT_TYPES closed union in code. */
  @Unique("conformity_events_subject_uq", 0)
  @Column({ length: 40, nullable: false })
  subject_type!: string;

  /** The governed fact's identity in its own plane — never a FK. */
  @Unique("conformity_events_subject_uq", 1)
  @Column({ pgType: "uuid", nullable: false })
  subject_uuid!: string;

  /** Human descriptor snapshot at decision time — survives the subject. */
  @Column({ pgType: "text", nullable: true })
  subject_label?: string;

  /** Closed-vocabulary lifecycle state — CONFORMITY_EVENT_STATES in code,
   *  enforced at the action boundary, never at the db layer. */
  @Column({ length: 30, nullable: false })
  state!: string;

  /** The operator carrying the work — nullable: triage may be unassigned. */
  @Column({ pgType: "uuid", nullable: true })
  assigned_to?: string;

  /** The operator's own words — nullable, never machine-generated. */
  @Column({ pgType: "text", nullable: true })
  note?: string;
}
