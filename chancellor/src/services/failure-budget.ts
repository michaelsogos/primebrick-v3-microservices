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
 *
 * Data access follows the repo doctrine: reads/writes flow through the
 * owning DomainServices (JobTriggersService/JobRunsService — svc pipeline,
 * hooks, actor sessions, optimistic locking), never raw dal handles.
 */

import { logger } from "@primebrick/sdk";
import { TRIGGER_SCHEDULE_SUBJECT_PREFIX } from "../domain/entities/job_trigger_entity.js";
import { JobTriggersService, JobRunsService, publishTriggerChanged } from "../modules/jobs/jobs.service.js";
import { disarmSchedule } from "./schedule-service.js";

/** The ratified budget — 5 consecutive terminal failures (D1). */
export const FAILURE_BUDGET = 5;

/** The system actor writing suspensions — `system:` prefixed so audit
 *  trails never confuse it with a user action. */
export const SUSPENSION_ACTOR = "system:failure-budget";

export type FailureClass = "job_fault" | "transient" | "platform_crypto" | "identity_config";

/** The closed classification vocabulary — error code → restore-routing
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
  MESSAGE_DECRYPT_FAILED: "platform_crypto",
  MESSAGE_KEY_PROVIDER_UNAVAILABLE: "platform_crypto",
  AUTH_ACTOR_UNRESOLVABLE: "identity_config",
  AUTH_USER_CONTEXT_MISSING: "identity_config",
};

/**
 * Budget-time classification (GAP-2/D8): `MESSAGE_DELIVERY_EXHAUSTED` is an
 * umbrella terminal state — its class is the embedded upstream `cause:<CODE>`
 * when one is provable (the SDK embeds it only for self-classifying transport
 * errors, never re-labelling the unproven). Bare exhaustion falls to the
 * deterministic safe default (`job_fault` — ratified vocabulary philosophy).
 */
function classifyForBudget(errorCode: string, errorDetail: string | undefined): FailureClass {
  if (errorCode !== "MESSAGE_DELIVERY_EXHAUSTED") return failureClass(errorCode);
  const cause = /cause:([A-Z_]+)/.exec(errorDetail ?? "")?.[1];
  return cause ? failureClass(cause) : "job_fault";
}

export function failureClass(errorCode: string): FailureClass {
  return CLASS_VOCABULARY[errorCode] ?? "job_fault";
}

/** Terminal outcomes that count toward the budget. */
const COUNTING_STATUSES = new Set(["failed", "lost"]);

const triggers = new JobTriggersService();
const runs = new JobRunsService();

/**
 * Evaluate the consecutive-failure chain for one trigger and suspend it
 * when the budget is exhausted. Invoked on every terminal run write —
 * schedule-fired and event-only uniformly. Idempotent: an already
 * suspended trigger is never re-patched nor re-disarmed, and a trigger
 * the live set cannot load (soft-deleted = user intent) is never
 * suspended at all.
 */
export async function evaluateFailureBudget(triggerUuid: string): Promise<void> {
  const trigger = await triggers.findByUuid(triggerUuid);
  if (!trigger) return; // not live — soft-deleted (user intent) or never existed
  const row = trigger as unknown as Record<string, unknown>;
  if (row.suspended_at != null) return; // already suspended — never re-suspend

  // The service returns the chain newest-first (created_at DESC) — the
  // ordering is load-bearing and owned by the query, not re-derived here.
  const chain = (await runs.listChainForTrigger(triggerUuid)) as Array<{
    status?: string;
    error_code?: string;
    error_detail?: string;
  }>;

  let consecutive = 0;
  let chainErrorCode: string | undefined;
  let chainErrorDetail: string | undefined;
  for (const run of chain) {
    if (run.status === "succeeded") break; // a terminal success breaks the chain
    if (!COUNTING_STATUSES.has(run.status ?? "")) continue; // skipped/dispatched: neither count nor break
    if (consecutive === 0) {
      // the newest failure IS what the trigger fails on now — code AND
      // detail (the detail carries the classified cause for the
      // DELIVERY_EXHAUSTED umbrella, GAP-2/D8)
      chainErrorCode = run.error_code;
      chainErrorDetail = run.error_detail;
    }
    consecutive += 1;
    if (consecutive >= FAILURE_BUDGET) break;
  }
  if (consecutive < FAILURE_BUDGET) return;

  const errorCode = chainErrorCode ?? "EXECUTION_ERROR";
  const reason = `${classifyForBudget(errorCode, chainErrorDetail)}:${errorCode}`;
  await triggers.patchRow(
    triggerUuid,
    row.version as bigint,
    { suspended_at: new Date(), suspended_reason: reason },
    SUSPENSION_ACTOR,
  );

  // Schedule-bearing triggers disarm onto the `suspended` mirror status —
  // the queued dues are purged and the due-lane gate suppresses leftovers.
  // Event-only triggers carry no declaration: suspension is the engine
  // gate alone (zero consumption, zero audit rows — the trigger is deaf).
  if (row.schedule_spec != null) {
    await disarmSchedule(`${TRIGGER_SCHEDULE_SUBJECT_PREFIX}${triggerUuid}`, SUSPENSION_ACTOR, "suspended");
  }

  // The live engine must reload the row — its in-memory copy predates the
  // suspension and would keep dispatching event-only triggers until the
  // next restart. The SAME publish helper the entity writes use — one
  // mechanism, one doctrinal justification for the lossy control plane.
  publishTriggerChanged(triggerUuid);

  logger.warn(`trigger ${triggerUuid} suspended after ${FAILURE_BUDGET} consecutive failures (${reason})`, {
    tags: ["jobs"],
  });
}
