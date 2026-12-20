/**
 * triggers-engine — arms/fires dispatches from `chancellor.job_triggers`.
 *
 * A trigger declares an optional event source and/or an optional schedule
 * against a callable target (three execution paths):
 *
 *   event + schedule → event-gated timer: a matching event arms the
 *                      schedule, a non-matching event disarms it
 *                      (fail-closed — the world's state gates the timer)
 *   event only       → immediate dispatch: a matching event publishes the
 *                      forward envelope straight onto the due trampoline
 *                      (no JetStream schedule, nothing to disarm)
 *   schedule only    → pure timer: always armed while enabled — every
 *                      schedule mirror is trigger-owned, user-made or
 *                      materialized from a module declaration
 *
 * `run_as` semantics → dispatch lane:
 *   "originator" → the event publisher's auth headers ride the dispatch
 *                  verbatim; an event with no auth material is refused
 *                  (fail-closed, never impersonated). Meaningful only with
 *                  an event source — schedule-only "originator" triggers
 *                  can never arm (no message to forward headers from) and
 *                  are rejected.
 *   "author"     → the trigger author's AuthUser is resolved fresh via
 *                  `auth.ctl.resolve_user` and serialized into headers;
 *                  cached per live trigger, re-resolved on reload.
 *                  Resolution failure (deleted/disabled author, backend
 *                  down) fails closed.
 *   "system"     → no user context at all.
 *
 * "author" and "originator" dispatches both travel the USER forward lane —
 * they carry a user identity; the lane split is identity-presence, not
 * origin.
 *
 * Reload tap: trigger CRUD publishes `jobs.ctl.triggers.changed` so a
 * running instance picks up changes without restart. New event subjects
 * still need a process restart (subscriptions are bind-time only).
 */

import {
  NatsClient,
  ENTITY_EVENTS_STREAM,
  forwardAuthHeaders,
  forwardedActor,
  applyPayloadMap,
  serializeAuthUserToHeaders,
  getAuthConfig,
  callNats,
  msgHeader,
  INSTANCE_PIN_HEADER,
  type PayloadMap,
  type PayloadMapContext,
  type AuthUser,
  logger,
} from "@primebrick/sdk";
import { callablePayloadSchema } from "./callable-catalog.js";
import type { MsgHdrs } from "@nats-io/transport-node";
import { JobTriggersService } from "../modules/jobs/jobs.service.js";
import { JobTriggerEntity, TRIGGER_SCHEDULE_SUBJECT_PREFIX, trampolineSubject } from "../domain/entities/job_trigger_entity.js";

/** Owning entity surface — module-scope (I/O-free ctor, lazy DAL). */
const triggers = new JobTriggersService();
import { declareSchedule, disarmSchedule, dropScheduleMirror, getScheduleRow } from "./schedule-service.js";
import { FORWARD_ENVELOPE_MARK, type JobForwardEnvelope } from "./due-forwarder.js";
import { type RuleFilter } from "../domain/jsonb-contracts.js";

type Lane = "user" | "system";

const AUTH_RESOLVE_USER_SUBJECT = "auth.ctl.resolve_user";

function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const seg of path.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

/**
 * Numeric coercion for comparisons — ext-json delivers EVERY integer as
 * `bigint` (canonical codec), while stored filter specs (`job_triggers.filter`
 * jsonb) arrive as plain `number`. A `typeof` gate on "number" alone makes
 * `gt`/`lt`/`eq` reject every integer field on real events — verified live.
 * Non-safe-integer magnitudes stay uncoerced (precision honesty: a bigint
 * beyond MAX_SAFE_INTEGER must not silently truncate into a comparison).
 */
const asNum = (v: unknown): number | undefined => {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "bigint") {
    return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(v)
      : undefined;
  }
  return undefined;
};

function matchFilter(filters: unknown, payload: unknown): boolean {
  if (!Array.isArray(filters) || filters.length === 0) return true;
  return (filters as RuleFilter[]).every((f) => {
    const actual = getPath(payload, f.field);
    const a = asNum(actual);
    const b = asNum(f.value);
    switch (f.op ?? "eq") {
      // `eq`/`neq` keep strict equality for non-numeric operands; when both
      // sides are numeric the comparison is by value, not by wire boxing.
      case "eq": return a !== undefined && b !== undefined ? a === b : actual === f.value;
      case "neq": return a !== undefined && b !== undefined ? a !== b : actual !== f.value;
      case "exists": return actual !== undefined && actual !== null;
      case "contains":
        return typeof actual === "string" && typeof f.value === "string" && actual.includes(f.value);
      case "gt": return a !== undefined && b !== undefined && a > b;
      case "lt": return a !== undefined && b !== undefined && a < b;
      default: return false;
    }
  });
}

export function triggerScheduleSubject(trigger: JobTriggerEntity): string {
  // UUID-keyed — stable across renames: a name change must never orphan
  // the old declaration subject or tombstone the mirror.
  return `${TRIGGER_SCHEDULE_SUBJECT_PREFIX}${trigger.uuid}`;
}

function forwardSubject(lane: Lane, trigger: JobTriggerEntity): string {
  return trampolineSubject(lane, trigger.uuid);
}

/** Live trigger state — the subscription is permanent, the map is the switch. */
const liveTriggers = new Map<string, JobTriggerEntity>(); // uuid → trigger
const boundSubjects = new Set<string>(); // event subjects with a live subscription

/**
 * Resolved author identity for "author"-lane headers AND `creator_email` —
 * resolved once per live trigger, dropped on reload. Fire-time freshness
 * beyond this snapshot is the due-forwarder auth checkpoint's job.
 */
const authorLaneUsers = new Map<string, AuthUser>(); // uuid → AuthUser
const authorLaneHeaders = new Map<string, Record<string, string>>(); // uuid → headers

async function loadTrigger(uuid: string): Promise<JobTriggerEntity | undefined> {
  return (await triggers.findByUuid(uuid)) as JobTriggerEntity | undefined;
}

/**
 * Resolve the trigger author's current AuthUser — shared by the
 * author-lane forward headers AND the `creator_email` payload-map meta
 * (one `auth.ctl.resolve_user` call per trigger, cached). `created_by`
 * holds the author's internal uuid (auditable convention).
 */
async function resolveCreator(trigger: JobTriggerEntity): Promise<AuthUser | undefined> {
  const cached = authorLaneUsers.get(trigger.uuid);
  if (cached) return cached;
  if (!trigger.created_by) return undefined;
  let user: AuthUser | null;
  try {
    user = await callNats<AuthUser | null>(AUTH_RESOLVE_USER_SUBJECT, { user_uuid: trigger.created_by });
  } catch (err) {
    logger.warn(
      `trigger "${trigger.name}": auth.ctl.resolve_user unreachable (${String(err)}) — creator resolution refused`,
      { tags: ["jobs"] },
    );
    return undefined;
  }
  if (!user) {
    logger.warn(
      `trigger "${trigger.name}": author ${trigger.created_by} no longer resolves`,
      { tags: ["jobs"] },
    );
    return undefined;
  }
  authorLaneUsers.set(trigger.uuid, user);
  return user;
}

/** Serialize the creator's AuthUser into author-lane forward headers. */
async function resolveAuthorHeaders(trigger: JobTriggerEntity): Promise<Record<string, string> | undefined> {
  const cached = authorLaneHeaders.get(trigger.uuid);
  if (cached) return cached;
  const user = await resolveCreator(trigger);
  if (!user) return undefined;
  const headers = serializeAuthUserToHeaders(user, getAuthConfig());
  authorLaneHeaders.set(trigger.uuid, headers);
  return headers;
}

/**
 * Compute the dispatch lane + auth headers for one trigger firing.
 * `msg` is the event message when an event source exists (schedule-only
 * triggers pass undefined). Undefined result = refused (fail-closed).
 */
async function laneAuth(
  trigger: JobTriggerEntity,
  msg?: { headers?: Parameters<typeof forwardAuthHeaders>[0]["headers"] },
): Promise<{ lane: Lane; headers?: Record<string, string> } | undefined> {
  switch (trigger.run_as) {
    case "system":
      return { lane: "system" };
    case "author": {
      const headers = await resolveAuthorHeaders(trigger);
      return headers ? { lane: "user", headers } : undefined;
    }
    default: {
      // "originator" — requires an event message to forward auth from.
      if (!msg) {
        logger.warn(
          `trigger "${trigger.name}": run_as "originator" requires an event source — dispatch refused`,
          { tags: ["jobs"] },
        );
        return undefined;
      }
      const headers = forwardAuthHeaders(msg);
      if (Object.keys(headers).length === 0) {
        logger.warn(
          `trigger "${trigger.name}": event on ${trigger.event_subject} has no auth headers — user-lane dispatch refused`,
          { tags: ["jobs"] },
        );
        return undefined;
      }
      return { lane: "user", headers };
    }
  }
}

/**
 * Materialize one matched firing: resolve the lane + payload map, then
 * arm the schedule (schedule-bearing triggers) or publish the envelope
 * straight onto the due trampoline (immediate triggers).
 */
async function dispatch(
  trigger: JobTriggerEntity,
  eventPayload: unknown,
  msg?: { headers?: Parameters<typeof forwardAuthHeaders>[0]["headers"] },
): Promise<void> {
  // Suspension gate — the single chokepoint for EVERY event-driven path
  // (immediate dispatch AND event-match timer arm). A suspended trigger
  // is deaf: zero dispatch, zero audit rows — the events keep flowing to
  // every other listener, this one simply does not consume them. The
  // badge + the 5-failure chain in the runs ARE the audit trail.
  if (trigger.suspended_at != null) return;
  const auth = await laneAuth(trigger, msg);
  if (!auth) return;

  // Payload map resolves against THIS event's snapshot — every schedule
  // fire replays the arm-time mapped request by design. `creator_email`
  // resolves lazily (one cached resolve_user call, shared with the
  // author-lane) only when the map actually references it.
  const actor = msg ? forwardedActor(msg) : {};
  const ctx: PayloadMapContext = {
    actor_uuid: actor.actor_uuid ?? trigger.created_by,
    actor_email: actor.actor_email,
    trigger_id: trigger.uuid,
    fired_at: Date.now(),
    actor_locale: actor.actor_locale,
  };
  const usesCreatorEmail = (v: unknown): boolean =>
    typeof v === "object" && v !== null &&
    (((v as Record<string, unknown>).kind === "meta" && (v as Record<string, unknown>).meta === "creator_email") ||
      Object.values(v as Record<string, unknown>).some(usesCreatorEmail));
  const map = trigger.payload_map as PayloadMap;
  if (map && Object.values(map).some(usesCreatorEmail)) {
    ctx.creator_email = (await resolveCreator(trigger))?.email ?? undefined;
  }
  const mapped = applyPayloadMap(map, eventPayload, ctx, await callablePayloadSchema(trigger.target_subject));

  const envelope: JobForwardEnvelope = {
    [FORWARD_ENVELOPE_MARK]: true,
    target: trigger.target_subject,
    payload: mapped,
    schedule_subject: trigger.schedule_spec ? triggerScheduleSubject(trigger) : undefined,
    // Instance pin (arch-dynamic-port-fabric S2): the pin enters with the
    // triggering event — same header grammar as the HTTP plane — and
    // travels INSIDE the envelope across every lane (it is transport
    // routing metadata, never user identity, so no lane filters it).
    // The due-forwarder is the single enforcement point: it rewrites
    // the final subject when present. Absent pin = production semantics.
    pin: msg?.headers ? (msgHeader(msg.headers, INSTANCE_PIN_HEADER) ?? undefined) : undefined,
  };

  if (trigger.schedule_spec) {
    // Admin pause gate — a paused trigger schedule stays suppressed on
    // BOTH arm paths (timer re-derive AND event-match re-arm); without
    // this a matching event would resurrect the schedule under the hold.
    const row = await getScheduleRow(triggerScheduleSubject(trigger));
    if (row?.status === "paused") {
      logger.debug(`trigger "${trigger.name}": arm suppressed — schedule paused`, { tags: ["jobs"] });
      return;
    }
    // The NATS schedule target MUST live in the JOBS stream capture set —
    // a service-owned callable subject does not. The schedule fires on the
    // engine-internal forward trampoline; the due-forwarder republishes
    // `payload` verbatim to `trigger.target_subject`.
    //
    // TOC-5a — ADR-51 fire-time indirection (fork B, ratified D1/D2/D3
    // 2026-12-09): the declaration is pure timing + pointers and never
    // embeds the business envelope. The envelope lives on the per-trigger
    // source subject `jobs.payload.chancellor.<uuid>` (stream-captured) as the
    // latest rollup-compacted message; at fire time the scheduler reads
    // THAT message and fires its payload+headers verbatim. Resealing the
    // payload (key rotation) never moves the schedule — the declaration
    // is never republished for maintenance. Publish ordering: source
    // BEFORE declaration, so a fire can never beat the source into the
    // stream. `Nats-Rollup: sub` keeps exactly one source message per
    // trigger and never propagates into fires — the server does not
    // forward reserved `Nats-*` headers at fire republication (verified
    // live: real due-lane fires carry no Nats-Rollup).
    const sourceSubject = `jobs.payload.chancellor.${trigger.uuid}`;
    await NatsClient.publish(sourceSubject, envelope, { ...auth.headers, "Nats-Rollup": "sub" });
    await declareSchedule({
      schedule_subject: triggerScheduleSubject(trigger),
      schedule: trigger.schedule_spec,
      target: forwardSubject(auth.lane, trigger),
      trigger_uuid: trigger.uuid,
      source: sourceSubject,
      mirror_target: trigger.target_subject,
    });
  } else {
    // Immediate — the envelope lands on the same trampoline the due-
    // forwarder already consumes. durable publish, not core:
    // the trampoline subject is stream-captured — only a PubAck proves
    // the fire was durably stored; a core publish can silently drop.
    await NatsClient.publish(forwardSubject(auth.lane, trigger), envelope, auth.headers);
  }
}

async function onEvent(triggerUuid: string, payload: unknown, msg: { headers?: Parameters<typeof forwardAuthHeaders>[0]["headers"] }): Promise<void> {
  const trigger = liveTriggers.get(triggerUuid);
  // liveTriggers only ever holds non-deleted rows — `deleted_at` IS the
  // disable flag (loadTrigger filters deleted, refresh evicts them).
  if (!trigger) return;

  if (matchFilter(trigger.filter, payload)) {
    await dispatch(trigger, payload, msg);
  } else if (trigger.schedule_spec) {
    // Paused schedules are immune to system disarms — the admin's hold
    // outranks the event's world-state verdict (nothing live to drop
    // anyway; flipping paused→disarmed would silently erase the hold).
    if ((await getScheduleRow(triggerScheduleSubject(trigger)))?.status === "paused") return;
    // Event-gated timer: world stopped matching → disarm (fail-closed).
    // A failed disarm leaves the timer firing on a non-matching world —
    // never swallowed: the failure is loud and retryable on the next event.
    await disarmSchedule(triggerScheduleSubject(trigger), `system:trigger:${trigger.name}`).catch((err) => {
      logger.error(
        `trigger "${trigger.name}": gated disarm failed (${String(err)}) — schedule still armed`,
        { tags: ["jobs"] },
      );
    });
  }
}

/** Arm a schedule-only trigger directly (no event gate). */
async function armTimer(trigger: JobTriggerEntity): Promise<void> {
  if (!trigger.schedule_spec || trigger.event_subject) return;
  try {
    await dispatch(trigger, {});
  } catch (err) {
    logger.warn(`trigger "${trigger.name}": schedule-only arm failed (${String(err)})`, { tags: ["jobs"] });
  }
}

/**
 * One shielded subscription per event subject. The fan-out resolves
 * `liveTriggers` AT DELIVERY TIME — never a snapshot: a trigger enabled
 * after boot (or moved onto an already-bound subject) must receive
 * events without a restart, and a disabled one must stop receiving them.
 */
async function bindSubject(subject: string): Promise<void> {
  if (boundSubjects.has(subject)) return;
  boundSubjects.add(subject);
  // Fan-out is liveTriggers-resolution at delivery, and ISOLATED per
  // trigger: a thrown dispatch is caught and logged here — it must never
  // reject the handler. Under the JetStream durable binding (events.*)
  // a rejection would nak → redeliver → re-fire the sibling triggers
  // that already succeeded (duplicate runs). Failed triggers on that
  // event are logged-and-lost until per-run idempotency lands.
  const dispatch = (payload: unknown, msg: { headers?: MsgHdrs }) =>
    Promise.all(
      [...liveTriggers.values()]
        .filter((t) => t.event_subject === subject)
        .map((t) =>
          onEvent(t.uuid, payload, msg).catch((err) =>
            logger.error(`trigger ${t.uuid} dispatch failed on ${subject}`, {
              err: err instanceof Error ? err.message : String(err),
              tags: ["jobs"],
            }),
          ),
        ),
    ).then(() => {});

  if (subject.startsWith("events.")) {
    // ENTITY_EVENTS lane — DURABLE pull consumer. One durable per bound
    // subject; chancellor replicas share the work through the same durable name
    // (pull consumers split deliveries like a queue group). Durable name
    // sanitizes `.`/`>` — illegal chars in consumer names.
    await NatsClient.jetstreamSubscribe({
      stream: ENTITY_EVENTS_STREAM,
      durable: `chancellor-${subject.replace(/[.>*]+/g, "-").replace(/-$/, "")}`,
      filterSubject: subject,
      handler: (payload, msg) => dispatch(payload, msg),
    });
    logger.done(`trigger subscription bound on ${subject} (durable=ENTITY_EVENTS)`, { tags: ["jobs"] });
    return;
  }
  // Queue "chancellor" — WORK subject: when multiple chancellor replicas run, NATS
  // delivers each event to exactly ONE member (verified empirically:
  // queued subscribers split deliveries; unqueued ones all receive a
  // copy — that would double-dispatch every matching trigger).
  // `jobs.ctl.triggers.changed` below stays unqueued on purpose: the
  // reload is a broadcast every replica must see to keep liveTriggers
  // consistent.
  await NatsClient.subscribe(subject, (payload, msg) => dispatch(payload, msg), { queue: "chancellor" });
  logger.done(`trigger subscription bound on ${subject} (queue=job)`, { tags: ["jobs"] });
}

export async function refreshTrigger(uuid: string): Promise<void> {
  const trigger = await loadTrigger(uuid);
  const prev = liveTriggers.get(uuid);
  liveTriggers.delete(uuid);
  authorLaneHeaders.delete(uuid);
  authorLaneUsers.delete(uuid);
  // Any prior timer disarms first — covers disable, delete, and
  // source/schedule shape changes in one step. The failure is loud:
  // a failed disarm leaves a timer firing for a trigger that no longer
  // wants it.
  if (prev?.schedule_spec) {
    const subject = triggerScheduleSubject(prev);
    // Paused schedules keep their hold through a refresh: skip disarm
    // (nothing live anyway — the flip would erase the paused marker)
    // and skip the re-arm below (the dispatch paused-gate covers it, but
    // we also leave the mirror untouched so the hold stays readable).
    const paused = (await getScheduleRow(subject))?.status === "paused";
    if (!paused) {
      await disarmSchedule(subject, `system:trigger:${prev.name}`).catch((err) => {
        logger.error(
          `trigger "${prev.name}": refresh disarm failed (${String(err)}) — schedule may still be armed`,
          { tags: ["jobs"] },
        );
      });
    }
    // Trigger deleted → the mirror row goes too: a disarmed tombstone
    // would list a schedule nobody can ever re-arm. Runs even on paused
    // rows — a deleted owner drops its tombstone regardless of holds.
    if (!trigger) {
      await dropScheduleMirror(subject, "system:triggers-engine").catch((err) => {
        logger.warn(`trigger "${prev.name}": mirror row drop failed (${String(err)})`, { tags: ["jobs"] });
      });
    }
  }
  // loadTrigger excludes soft-deleted rows — a deleted (=disabled) trigger
  // never re-enters liveTriggers; its mirror dropped above.
  if (!trigger) return;
  liveTriggers.set(uuid, trigger);
  // A trigger enabled at runtime can carry an event_subject nobody was
  // subscribed to at boot — bind it now or its events never arrive.
  // The suspended never re-arm: the re-arm path is the restore flow's
  // job (resume/contract-change/service re-registration), never a bare
  // row reload.
  if (trigger.event_subject) await bindSubject(trigger.event_subject);
  else if (trigger.schedule_spec && trigger.suspended_at == null) await armTimer(trigger);
}

export async function startTriggersEngine(): Promise<void> {
  // Soft-deleted rows are excluded by default — `deleted_at` IS the
  // disable flag, no `enabled` column exists.
  const liveRows = (await triggers.listLive()) as JobTriggerEntity[];

  // One shielded subscription per event subject (dedup) — `bindSubject`
  // fans out to `liveTriggers` at delivery time, so late-enabling a
  // trigger needs no re-subscribe when the subject is already bound.
  const bySubject = new Set<string>();
  for (const trigger of liveRows) {
    liveTriggers.set(trigger.uuid, trigger);
    if (trigger.event_subject) bySubject.add(trigger.event_subject);
  }
  for (const subject of bySubject) {
    await bindSubject(subject);
  }

  // Schedule-only triggers arm at boot — there is no event to gate them.
  // Suspended ones never do: the restart must not resurrect what the
  // failure budget killed (the mirror purge is only half the hold — this
  // gate is the other half).
  for (const trigger of liveTriggers.values()) {
    if (!trigger.event_subject && trigger.schedule_spec && trigger.suspended_at == null) await armTimer(trigger);
  }

  // Reload tap: trigger CRUD publishes here so a running instance picks up
  // changes without restart. Core pub/sub — `jobs.ctl.*` is the control
  // plane, never stream-captured; a missed event self-heals on restart.
  await NatsClient.subscribe<{ trigger_uuid?: string }>(
    "jobs.ctl.triggers.changed",
    async (data) => {
      if (data?.trigger_uuid) await refreshTrigger(data.trigger_uuid);
    },
  );

  logger.done(`triggers-engine: ${liveTriggers.size} trigger(s) on ${boundSubjects.size} subject(s)`, { tags: ["jobs"] });
}
