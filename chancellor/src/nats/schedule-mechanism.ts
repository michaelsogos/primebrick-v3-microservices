/**
 * schedule-mechanism — the RAW JetStream schedule primitives, private to
 * primebrick-chancellor. Moved out of the SDK on purpose: a service that could
 * call these directly could create a declaration with no mirror row (an
 * orphan by design). The ONLY writer is `schedule-service.ts`, invoked
 * by the triggers engine — every schedule mirror is owned by a
 * `job_triggers` row. It wraps these primitives in the atomic protocol
 * (PubAck → read-back → mirror → compensation).
 *
 * Verified empirically against nats-server 2.14.3:
 *   - The purge inside a cancel publish is applied AT PubAck time — the
 *     declaration is already gone 1ms after the publish resolves, so the
 *     read-back verify in disarmSchedule is a real, synchronous check.
 *   - A publish on a `jobs.schedule.*` subject SUCCEEDS even when the
 *     declaration cannot schedule (e.g. missing `allow_msg_schedules`,
 *     invalid spec accepted then dropped): the PubAck proves storage,
 *     never schedulability — hence the read-back on arm.
 */

import { JetStreamApiError } from "@nats-io/jetstream";
import { NatsClient, JOB_SCHEDULE_HEADERS } from "@primebrick/sdk";

export interface EnsureJobScheduleOpts {
  /**
   * Unique schedule subject — `jobs.schedule.<svc>.<name>[.<entity-id>]`.
   * One schedule per subject; republishing replaces it atomically.
   */
  scheduleSubject: string;
  /** `"@every 5m"` (≥1m floor) | `"@at 2025-12-01T09:00:00Z"` | cron expression. */
  schedule: string;
  /** Subject the stored message is republished to at fire time —
   *  `jobs.due.user.*` or `jobs.due.system.*`. Must be covered by the same
   *  stream's subjects. */
  target: string;
  /** Payload stored on the schedule message — fired verbatim unless
   *  `source` is set. Serialized via extJson by publish. */
  payload?: unknown;
  /** Fire-time indirection (ADR-51): at fire time the scheduler reads the
   *  LATEST message on this subject and fires THAT as the payload — the
   *  schedule declaration never holds business state. */
  source?: string;
  /** `Nats-Schedule-TTL` — auto-purge the schedule after this duration. */
  ttl?: string;
  /**
   * Extra headers stamped on the declaration and forwarded VERBATIM to the
   * fired message. For `jobs.due.user.*` targets pass the triggering
   * message's auth headers via `forwardAuthHeaders()` so the executor can
   * run the full L2+RBAC chain on the ORIGINATING user.
   */
  forwardHeaders?: Record<string, string>;
}

/**
 * Internal spec → NATS wire spec. The SYSTEM grammar stays 5-field cron
 * (`minute hour dom mon dow` — sub-minute schedules are not jobs, they
 * are a design error); nats-server ≥2.10 speaks 6-field cron with the
 * seconds field FIRST. The boundary prepends `0 ` — fire exactly at
 * second 0, identical semantics to the 5-field intent. `*` would mean
 * every second — the opposite of the minute floor. `@every`/`@at` pass
 * through verbatim.
 */
export function toNatsScheduleSpec(spec: string): string {
  const s = spec.trim();
  if (s.startsWith("@")) return s;
  return `0 ${s}`;
}

/**
 * Arm a JetStream schedule. Publishes the declaration message — the NATS
 * server itself republishes `payload`/`source` to `target` per `schedule`.
 * INTERNAL: only schedule-service may call this.
 */
export async function ensureJobSchedule(opts: EnsureJobScheduleOpts): Promise<bigint> {
  const hdrs: Record<string, string> = {
    ...opts.forwardHeaders,
    [JOB_SCHEDULE_HEADERS.schedule]: toNatsScheduleSpec(opts.schedule),
    [JOB_SCHEDULE_HEADERS.target]: opts.target,
  };
  if (opts.ttl) hdrs[JOB_SCHEDULE_HEADERS.ttl] = opts.ttl;
  if (opts.source) hdrs[JOB_SCHEDULE_HEADERS.source] = opts.source;
  return NatsClient.publish(opts.scheduleSubject, opts.payload ?? null, hdrs);
}

/**
 * Disarm a previously armed schedule. The cancellation MUST go to a
 * different subject than `scheduleSubject` (a same-subject publish would
 * just replace the declaration). INTERNAL: only schedule-service may call
 * this.
 */
export async function cancelJobSchedule(
  scheduleSubject: string,
  cancelSubject: string,
): Promise<bigint> {
  if (cancelSubject === scheduleSubject) {
    throw new Error(
      "cancelJobSchedule: cancelSubject must differ from scheduleSubject (same-subject publish replaces the schedule)",
    );
  }
  return NatsClient.publish(cancelSubject, null, {
    [JOB_SCHEDULE_HEADERS.next]: "purge",
    [JOB_SCHEDULE_HEADERS.scheduler]: scheduleSubject,
  });
}

/** One live schedule declaration found in the stream (read via `last_by_subj`). */
export interface JobScheduleDeclaration {
  subject: string;
  /** `Nats-Schedule` spec — "@every 5m" (≥1m floor), cron, "@at …". */
  schedule: string | undefined;
  /** `Nats-Schedule-Target` — the fired republish destination. */
  target: string | undefined;
  seq: number;
}

/**
 * Read the live declaration stored on `scheduleSubject`, or `null` when no
 * message exists (schedule purged / never armed / stream wiped). Uses the
 * JetStream `last_by_subj` direct-get — O(1) per subject.
 */
export async function getJobSchedule(
  scheduleSubject: string,
  stream = "JOBS",
): Promise<JobScheduleDeclaration | null> {
  const jsm = await NatsClient.getJetStreamManager();
  try {
    const sm = await jsm.streams.getMessage(stream, { last_by_subj: scheduleSubject });
    if (sm === null) return null;
    return {
      subject: sm.subject,
      schedule: sm.header?.get(JOB_SCHEDULE_HEADERS.schedule),
      target: sm.header?.get(JOB_SCHEDULE_HEADERS.target),
      seq: sm.seq,
    };
  } catch (error) {
    // 10037 = no message found — the expected "absent" answer.
    if (error instanceof JetStreamApiError && error.apiError().err_code === 10037) return null;
    throw error;
  }
}

/**
 * Enumerate every live `jobs.schedule.*` declaration in the stream via the
 * stream-info subject index — READ-ONLY, zero consumer creation. The previous
 * implementation created a durable-named pull consumer per enumeration whose
 * only cleanup was a `finally` delete: any process death mid-enumeration (dev
 * watch-reload hits this constantly) leaked an immortal fossil — 288 leaked
 * in dev over 35 days before TOC-7. Now the leak is impossible by
 * construction: the object that could leak does not exist. Verified against
 * the live server: `subjects_filter` returns exactly the same subject set
 * the consumer walk used to produce.
 */
export async function listJobScheduleSubjects(stream = "JOBS"): Promise<string[]> {
  const jsm = await NatsClient.getJetStreamManager();
  const info = await jsm.streams.info(stream, { subjects_filter: "jobs.schedule.>" });
  return Object.keys(info.state.subjects ?? {}).sort();
}

/**
 * Fossil-consumer sweep (TOC-7). Post-fix no legitimate consumer can ever
 * again be named `sched-enum-*` (the enumeration that minted them no longer
 * exists) or `audit-*` (fossils of long-removed code) — those namespaces are
 * proof-of-abandonment by construction, so the sweep deletes on sight. The
 * epoch millis embedded in each fossil name carry a free exact age: anything
 * younger than the guard survives, covering the mixed-version transition
 * window where a not-yet-upgraded instance could still be mid-enumeration.
 * Per-consumer delete failures never abort the sweep — convergence matters
 * more than any single pass. Returns the deleted names for the caller to log.
 */
export async function purgeEnumerationFossils(stream = "JOBS", now = Date.now()): Promise<string[]> {
  const jsm = await NatsClient.getJetStreamManager();
  const FOSSIL_MIN_AGE_MS = 15 * 60 * 1000;
  // Two-phase collect-then-delete — NEVER delete while iterating: the server
  // paginates the consumer list by offset, and deleting entries mid-walk
  // shifts every subsequent entry down past the cursor, skipping them
  // (prova del 9 2026-12-09: 250 deleted, 47 skipped on a 303-consumer stream).
  const fossils: string[] = [];
  for await (const c of jsm.consumers.list(stream)) {
    const prefix = ["sched-enum-", "audit-"].find((p) => c.name.startsWith(p));
    if (!prefix) continue;
    const ts = Number(c.name.slice(prefix.length));
    if (!Number.isFinite(ts) || now - ts < FOSSIL_MIN_AGE_MS) continue;
    fossils.push(c.name);
  }
  const deleted: string[] = [];
  for (const name of fossils) {
    try {
      await jsm.consumers.delete(stream, name);
      deleted.push(name);
    } catch {
      // transient — the next pass retries; convergence is the contract.
    }
  }
  return deleted;
}

/**
 * Disarm a set of schedules — or ALL live ones with `"all"`. Single purge
 * logic: resolves the subject list then applies `cancelJobSchedule` per
 * subject (the only mechanism — a `jobs.cancel.*` purge publish). Every
 * per-subject failure is collected, not thrown: a disarm pass must run to
 * completion so one bad subject cannot shield the rest. Returns per-subject
 * outcomes for the caller to log/surface.
 */
export async function cancelJobSchedules(
  subjects: string[] | "all",
  stream = "JOBS",
): Promise<{ subject: string; ok: boolean; error?: string }[]> {
  const list = subjects === "all" ? await listJobScheduleSubjects(stream) : subjects;
  const results: { subject: string; ok: boolean; error?: string }[] = [];
  for (const scheduleSubject of list) {
    const rest = scheduleSubject.replace(/^jobs\.schedule\./, "");
    if (rest === scheduleSubject) {
      results.push({ subject: scheduleSubject, ok: false, error: "not a jobs.schedule.* subject" });
      continue;
    }
    try {
      await cancelJobSchedule(scheduleSubject, `jobs.cancel.${rest}`);
      results.push({ subject: scheduleSubject, ok: true });
    } catch (error) {
      results.push({ subject: scheduleSubject, ok: false, error: String(error) });
    }
  }
  return results;
}
