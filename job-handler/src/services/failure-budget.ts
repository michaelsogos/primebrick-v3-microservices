/**
 * failure-budget — the ownership-aware failure-recovery core (TIC-6 freeze,
 * plan bugfix-job-message-key-generation-loop.md).
 *
 * THE LAW (user decision 2026-12): at 5 consecutive terminal failures
 * something MUST happen in every error class — a job that keeps failing
 * forever is infinite resource consumption nobody watches. The machinery:
 *
 *   - the budget counts per TRIGGER (never per schedule — event-only
 *     dispatches fail identically and carry no schedule_subject);
 *   - only terminal outcomes walk the chain: `failed`/`lost` count,
 *     `succeeded` breaks it, everything else (skipped, dispatched)
 *     neither counts nor breaks;
 *   - at 5 the trigger is SUSPENDED: `suspended_at`/`suspended_reason`
 *     written by the system actor (never user-writable — suspension is
 *     system-imposed, user actions stay pause/resume/disable) and the
 *     schedule declaration disarmed onto the `suspended` mirror status;
 *   - the reason is `<class>:<error_code>` — the class routes the restore
 *     (transient → silent at service re-registration; job_fault → module
 *     contract change or manual; platform_crypto → re-arm re-seals the
 *     payload with the current key generation; identity_config → editing
 *     the incoherent configuration IS the cure);
 *   - safe by construction: suspended is system-owned, so every automatic
 *     restore only ever undoes the system's own action — never user intent.
 */

import { logger, NatsClient } from "@primebrick/sdk";
import { Filter, field, Sort } from "@primebrick/dal-pg";
import { getDal } from "../db/dal.js";
import { JobTriggerEntity, TRIGGER_SCHEDULE_SUBJECT_PREFIX } from "../domain/entities/job_trigger_entity.js";
import { JobRunEntity } from "../domain/entities/job_run_entity.js";
import { disarmSchedule } from "./schedule-service.js";

/** The ratified budget — 5 consecutive terminal failures (D1). */
export const FAILURE_BUDGET = 5;

/** The system actor writing suspensions — `system:` prefixed so audit
 *  trails never confuse it with a user action. */
export const SUSPENSION_ACTOR = "system:failure-budget";

export type FailureClass = "job_fault" | "transient" | "platform_crypto" | "identity_config";

/** The closed classification vocabulary — error codes emesso → restore-routing
 *  class. Unknown codes classify `job_fault`: deterministic is the safe
 *  default (a transient that never heals still suspends; a job-fault
 *  misclassified as transient would loop). */
const CLASS_VOCABULARY: Record<string, FailureClass> = {
  HANDLER_ERROR: "job_fault",
  VALIDATION_ERROR: "job_fault",
  EXECUTION_ERROR: "job_fault",
  DENIED: "job_fault",
  DISPATCH_ERROR: "transient",
  DISPATCH_TIMEOUT: "transient",
  MESSAGE_KEY_GENERATION_UNKNOWN: "platform_crypto",
  MESSAGE_PLAINTEXT_REJECTED: "platform_crypto",
  MESSAGE_INTEGRITY_VIOLATION: "platform_crypto",
  AUTH_ACTOR_UNRESOLVABLE: "identity_config",
  AUTH_USER_CONTEXT_MISSING: "identity_config",
};

export function failureClass(errorCode: string): FailureClass {
  return CLASS_VOCABULARY[errorCode] ?? "job_fault";
}

/** Terminal outcomes that count toward the budget. */
const COUNTING_STATUSES = new Set(["failed", "lost"]);

interface RunRow {
  status?: string;
  error_code?: string;
  created_at?: Date | string;
}

/**
 * Evaluate the consecutive-failure chain for one trigger and suspend it
 * when the budget is exhausted. Invoked on every terminal run write —
 * schedule-fired and event-only uniformly. Idempotent: an already
 * suspended trigger is never re-patched nor re-disarmed, and a trigger
 * the live set cannot load (soft-deleted = user intent) is never
 * suspended at all.
 */
export async function evaluateFailureBudget(triggerUuid: string): Promise<void> {
  const dal = getDal() as unknown as {
    findAll: (entity: unknown, fields?: unknown, options?: unknown) => Promise<unknown[]>;
    update: (entity: unknown, patch: Record<string, unknown>, options?: unknown) => Promise<unknown>;
  };

  const triggers = (await dal.findAll(JobTriggerEntity, null, {
    filters: [Filter.fieldValue(field(JobTriggerEntity, "uuid"), "=", triggerUuid)],
  })) as Array<Record<string, unknown>>;
  const trigger = triggers[0];
  if (!trigger) return; // not live — soft-deleted (user intent) or never existed
  if (trigger.suspended_at != null) return; // already suspended — never re-suspend

  const runs = (await dal.findAll(JobRunEntity, null, {
    filters: [Filter.fieldValue(field(JobRunEntity, "trigger_uuid"), "=", triggerUuid)],
    sorting: [Sort.by(field(JobRunEntity, "created_at"), "DESC")],
  })) as RunRow[];

  // Walk newest-first (JS sort is the belt on top of the SQL sort —
  // the chain order is load-bearing, never delegate it entirely).
  const ordered = [...runs].sort(
    (a, b) => new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime(),
  );

  let consecutive = 0;
  let chainErrorCode: string | undefined;
  for (const run of ordered) {
    if (run.status === "succeeded") break; // a terminal success breaks the chain
    if (!COUNTING_STATUSES.has(run.status ?? "")) continue; // skipped/dispatched: neither count nor break
    if (consecutive === 0) chainErrorCode = run.error_code; // the newest failure IS what the trigger fails on now
    consecutive += 1;
    if (consecutive >= FAILURE_BUDGET) break;
  }
  if (consecutive < FAILURE_BUDGET) return;

  const errorCode = chainErrorCode ?? "EXECUTION_ERROR";
  const reason = `${failureClass(errorCode)}:${errorCode}`;
  await dal.update(
    JobTriggerEntity,
    {
      uuid: triggerUuid,
      version: trigger.version,
      suspended_at: new Date(),
      suspended_reason: reason,
    },
    { actor: SUSPENSION_ACTOR },
  );

  // Schedule-bearing triggers disarm onto the `suspended` mirror status —
  // the queued dues are purged and the due-lane gate suppresses leftovers.
  // Event-only triggers carry no declaration: suspension is the engine
  // gate alone (zero consumption, zero audit rows — the trigger is deaf).
  if (trigger.schedule_spec != null) {
    await disarmSchedule(`${TRIGGER_SCHEDULE_SUBJECT_PREFIX}${triggerUuid}`, SUSPENSION_ACTOR, "suspended");
  }

  // The live engine must reload the row — its in-memory copy predates the
  // suspension and would keep dispatching event-only triggers until the
  // next restart. Same control-plane contract jobs.service uses (core
  // pub/sub, lossy by design: a miss self-heals at restart).
  NatsClient.publishEphemeralLossy("jobs.ctl.triggers.changed", { trigger_uuid: triggerUuid }).catch((err) => {
    logger.warn(`suspension reload publish failed (${String(err)})`, { tags: ["jobs"] });
  });

  logger.warn(`trigger ${triggerUuid} suspended after ${FAILURE_BUDGET} consecutive failures (${reason})`, {
    tags: ["jobs"],
  });
}
