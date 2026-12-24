/**
 * `chancellor.job_triggers` — the single declaration of record for EVERY
 * scheduled job: admin-managed business triggers AND module-declared
 * system triggers materialized at registration (`system_key` set).
 * A trigger binds an optional event source and/or an optional
 * schedule to a callable target:
 *
 *   event + schedule → event-gated timer (match arms, non-match disarms)
 *   event only       → immediate dispatch on match (no JetStream schedule)
 *   schedule only    → pure timer, always armed (absorbs ex-"manual")
 *
 * `event_subject`/`schedule_spec` are mutually mandatory — at least one
 * must be set (enforced in code, both nullable at rest).
 *
 * `target_subject` is a service-owned callable subject (e.g.
 * `emailsender.send`) picked from `census.callables`; `payload_map`
 * (PayloadMap DST) builds its request payload from the event.
 *
 * `run_as` decides the identity the fire runs under: "originator"
 * (the originator's AuthUser rides the event's forwarded headers — only
 * meaningful when an event source exists), "author" (the trigger author's
 * AuthUser, resolved via `auth.ctl.resolve_user` at dispatch time) or
 * "system" (opt-in, declared super-partes business process with no user
 * context — a permissioned callable will deny it). Both user-context
 * values materialize on the `jobs.due.user.*` lane.
 */
import {
  Entity,
  Key,
  Unique,
  UniqueIndex,
  Column,
  Calculated,
  type UUID,
  EntityBase,
  Auditable,
  AuditTrail,
  Deletable,
} from "@primebrick/dal-pg";
import { type PayloadMap } from "@primebrick/sdk";
import { RuleFilter } from "../jsonb-contracts.js";

/**
 * The schedule-mirror rollup subject for a trigger — `jobs.schedule.chancellor.<uuid>`.
 * The triggers engine materializes its JetStream declaration on this subject
 * and `job_run.schedule_subject` records it, so the `runs` reverse_ref on
 * the trigger meta filters runs by `<prefix>{uuid}`. Single source for the
 * convention: engine + meta share it.
 */
export const TRIGGER_SCHEDULE_SUBJECT_PREFIX = "jobs.schedule.chancellor.";

/**
 * Forward-trampoline grammar — `jobs.due.<lane>.chancellor.forward.<trigger_uuid>`.
 * The trigger uuid IS the subject tail: JH owns both the publisher
 * (triggers-engine) and the consumer (due-forwarder), so dispatch lineage
 * rides the subject itself — no envelope field, no redundancy. Single
 * source for the convention: builder and parser live together.
 */
export function trampolineSubject(lane: "user" | "system", triggerUuid: string): string {
  return `jobs.due.${lane}.chancellor.forward.${triggerUuid}`;
}

/** Inverse of {@link trampolineSubject} — the trigger uuid a due arrived on. */
export function trampolineTriggerUuid(subject: string): string | undefined {
  return /^jobs\.due\.(?:user|system)\.chancellor\.forward\.([0-9a-fA-F-]{36})$/.exec(subject)?.[1];
}

@Entity("job_triggers")
@AuditTrail()
@UniqueIndex({ name: "job_triggers_system_key_uq" })
export class JobTriggerEntity
  extends Deletable(Auditable(EntityBase)) {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Unique()
  @Column({ length: 200, nullable: false })
  name!: string;

  /** Stable module-owned job id — written ONCE at materialization by the
   *  declaring service, the reconcile anchor across releases. NULL on
   *  user-made triggers; a non-NULL value IS the system flag (`is_system`
   *  projects it — one physical source, never a second truth). Unique among
   *  live rows only — tombstones never block re-materialization. */
  @Unique("job_triggers_system_key_uq", 0)
  @Column({ nullable: true })
  system_key?: string;

  /** Event subject to subscribe, e.g. "customer.updated". NULL when the
   *  trigger is schedule-only. */
  @Column({ nullable: true })
  event_subject?: string;

  /** JSON filter — array of { field, op, value } evaluated on the event payload. */
  @Column({ jsType: RuleFilter, nullable: true })
  filter?: RuleFilter[];

  /** Schedule spec — "@every 1d", "@at …", cron. On event+schedule
   *  triggers it is materialized on match; on schedule-only triggers it
   *  arms directly. NULL for immediate (event-only) triggers. */
  @Column({ nullable: true })
  schedule_spec?: string;

  /** Due target — a callable subject from census.callables (e.g.
   *  emailsender.send), or a legacy jobs.due.<lane>.* subject. */
  @Column({ nullable: false })
  target_subject!: string;

  /** Trigger-owned payload map — `PayloadMap` DST from @primebrick/core:
   *  per target field, a {kind:"const"|"path"|"meta"} entry resolved
   *  against the event payload at arm/fire time. NULL/{} = verbatim forward. */
  @Column({ pgType: "jsonb", nullable: true })
  payload_map?: PayloadMap;

  /** originator | author | system — explicit opt-in, never inferred. */
  @Column({ length: 20, nullable: false })
  run_as!: string;

  /** System-imposed suspension instant — written ONLY by the failure-budget
   *  machinery, NEVER user-writable (suspension is system-imposed by
   *  doctrine; user actions stay pause/resume/disable). A non-NULL value
   *  IS the suspension: the engine never arms nor dispatches a suspended
   *  trigger, and every automatic restore only undoes the system's own
   *  action — safe by construction. */
  @Column({ pgType: "timestamptz", nullable: true })
  suspended_at?: Date;

  /** Why the system suspended — `<class>:<error_code>` composite. The
   *  class routes the restore: transient → silent at the target service's
   *  re-registration; job_fault → module contract change / manual;
   *  platform_crypto → re-arm re-seals with the current key generation
   *  (the cure); identity_config → editing the incoherent configuration
   *  is the cure. System-owned like `suspended_at`. */
  @Column({ nullable: true })
  suspended_reason?: string;

  /** System-owned trigger — `system_key IS NOT NULL`. True rows carry a
   *  code-owned interchange contract: event/target/run_as/payload_map/
   *  filter are frozen (the `depends_on.set` gate on `system_key` + the
   *  wire's frozen-set rule); `schedule_spec` and `name` stay user-owned. */
  @Calculated(`({self}.system_key IS NOT NULL)`, { pgType: "bool" })
  is_system?: boolean;
  // No `enabled` flag — DISABLE IS SOFT-DELETE (`deleted_at` via the
  // `Deletable` mixin). Doctrine: enable fields are a design error; the
  // soft-delete machinery gives disable + restore + audit + ELT deleted-row
  // UX for free.

  /** Run count on this trigger's mirror subject — SQL projection
   *  (`job_runs.schedule_subject = 'jobs.schedule.chancellor.' || uuid`). */
  @Calculated(
    `(SELECT count(*)::int FROM chancellor.job_runs jr WHERE jr.schedule_subject = '${TRIGGER_SCHEDULE_SUBJECT_PREFIX}' || {self}.uuid::text)`,
    { pgType: "int4" },
  )
  runs?: number;

  /** Latest run start on the mirror subject — `max(job_runs.created_at)`. */
  @Calculated(
    `(SELECT max(jr.created_at) FROM chancellor.job_runs jr WHERE jr.schedule_subject = '${TRIGGER_SCHEDULE_SUBJECT_PREFIX}' || {self}.uuid::text)`,
    { pgType: "timestamptz", nullable: true },
  )
  last_run?: Date;

  /** Next fire of the armed mirror — `job_schedules.next_fire_mirror_at`
   *  gated to `status='armed'` (the same gate the served `next_run_at`
   *  column applies). The engine mirrors NATS truth into that column:
   *  `Nats-Schedule-Next` header per fire + deterministic arm-time
   *  computation for `@every`/`@at` + a one-time UTC estimate for cron.
   *  NULL for disabled triggers and event-only triggers. */
  @Calculated(
    `CASE WHEN {self}.deleted_at IS NULL THEN (SELECT js.next_fire_mirror_at FROM chancellor.job_schedules js WHERE js.schedule_subject = '${TRIGGER_SCHEDULE_SUBJECT_PREFIX}' || {self}.uuid::text AND js.status = 'armed') END`,
    { pgType: "timestamptz", nullable: true },
  )
  next_run?: Date;
}
