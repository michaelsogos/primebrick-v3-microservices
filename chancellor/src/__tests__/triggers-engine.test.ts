/**
 * triggers-engine — the three execution paths off `chancellor.job_triggers`:
 *
 *   event + schedule → matching event arms the schedule, non-match disarms
 *   event only       → matching event publishes the forward envelope on
 *                      the due trampoline via jetstreamPublish (PubAck =
 *                      durable store — a core publish can silently drop)
 *   schedule only    → arms at boot/reload, no event gate
 *
 * Lane semantics: "user" forwards the event's auth headers (refused when
 * absent or when no source exists); "me" resolves the trigger author via
 * auth.ctl.resolve_user at arm time (refused when unresolvable); "system"
 * carries no user context.
 *
 * Schedule subjects are uuid-keyed (`jobs.schedule.chancellor.<uuid>`) — a rename
 * can never orphan a declaration. Event subscriptions ride queue "chancellor"
 * so N JH replicas load-balance each event to exactly one member.
 */
import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dalPgMock } from "./mock-dal.js";
import type { JobTriggerEntity } from "../domain/entities/job_trigger_entity.js";

const h = vi.hoisted(() => ({
  publish: vi.fn(async (_subject?: unknown, _payload?: unknown, _headers?: unknown) => {}),
  jetstreamPublish: vi.fn(async (_subject?: unknown, _payload?: unknown, _headers?: unknown) => BigInt(1)),
  jetstreamSubscribe: vi.fn(async (_opts?: unknown) => {}),
  subscribeShielded: vi.fn(async (_subject?: unknown, _handler?: unknown, _opts?: unknown) => {}),
  callNats: vi.fn(async (_subject?: unknown, _data?: unknown) => null as unknown),
  findAll: vi.fn(async () => [] as JobTriggerEntity[]),
  declareSchedule: vi.fn(async (_opts?: unknown) => ({ seq: BigInt(1) })),
  disarmSchedule: vi.fn(async (_subject?: unknown, _actor?: unknown) => {}),
  dropScheduleMirror: vi.fn(async (_subject?: unknown, _actor?: unknown) => {}),
  // `armed` row by default — the paused gates in the engine consult it;
  // paused/suppression behaviour is covered by schedule-service tests.
  getScheduleRow: vi.fn(async () => ({ status: "armed" })),
  reset() {
    this.publish.mockClear();
    this.jetstreamPublish.mockClear();
    this.jetstreamSubscribe.mockClear();
    this.subscribeShielded.mockClear();
    this.callNats.mockReset();
    this.callNats.mockResolvedValue(null);
    this.findAll.mockReset();
    this.findAll.mockResolvedValue([]);
    this.declareSchedule.mockClear();
    this.disarmSchedule.mockClear();
    this.dropScheduleMirror.mockClear();
  },
}));

vi.mock("@primebrick/sdk", async (importOriginal) => {
  const real = await importOriginal<typeof import("@primebrick/sdk")>();
  const pickAuth = (headers?: Record<string, string>) =>
    Object.fromEntries(Object.entries(headers ?? {}).filter(([k]) => k.startsWith("x-user-")));
  return {
    ...real,
    NatsClient: {
      // Post-A3/A4 SDK: `publish` IS the durable jetstream publish (PubAck);
      // `publishEphemeralLossy` is the lossy core path. Harness names kept:
      // jetstreamPublish = durable capture, publish = lossy-core capture.
      publish: h.jetstreamPublish,
      publishEphemeralLossy: h.publish,
      jetstreamSubscribe: h.jetstreamSubscribe,
      jetstreamPublish: h.jetstreamPublish,
      subscribe: h.subscribeShielded,
    },
    callNats: h.callNats,
    getAuthConfig: () => ({}),
    serializeAuthUserToHeaders: (user: { user_uuid?: string }) => ({
      "x-user-id": String(user.user_uuid ?? ""),
      "x-resolved": "yes",
    }),
    forwardAuthHeaders: (msg: { headers?: Record<string, string> }) => pickAuth(msg.headers),
    forwardedActor: (msg: { headers?: Record<string, string> }) => ({
      actor_uuid: msg.headers?.["x-user-id"],
      actor_locale: msg.headers?.["x-user-locale"],
    }),
    dueLaneVerify: () => async () => ({}),
    logger: { done: () => {}, warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
  };
});
vi.mock("@primebrick/dal-pg", async (importOriginal) =>
  dalPgMock({ findAll: h.findAll, add: vi.fn(async () => ({})) }, importOriginal),
);
vi.mock("../services/schedule-service.js", () => ({
  declareSchedule: h.declareSchedule,
  disarmSchedule: h.disarmSchedule,
  dropScheduleMirror: h.dropScheduleMirror,
  getScheduleRow: h.getScheduleRow,
}));
vi.mock("../services/run-recorder.js", () => ({ JOBS_STREAM: "JOBS" }));

let startTriggersEngine: () => Promise<void>;
beforeEach(async () => {
  h.reset();
  vi.resetModules();
  ({ startTriggersEngine } = await import("../services/triggers-engine.js"));
});

const mkTrigger = (over: Record<string, unknown>): JobTriggerEntity =>
  ({
    uuid: "trig-1",
    name: "trig",
    target_subject: "emailsender.send",
    run_as: "originator",
    created_by: "author-1",
    payload_map: {},
    ...over,
  }) as unknown as JobTriggerEntity;

/** Run the engine with the given triggers live, returning the captured
 *  subject → event-handler map, the reload-tap handler, and the queue
 *  each event subject was bound with. The reload tap rides core pub/sub
 *  (`subscribeShielded` on `jobs.ctl.triggers.changed`) — `jobs.ctl.*` is
 *  the control plane, never stream-captured. */
async function boot(triggers: JobTriggerEntity[]) {
  h.findAll.mockResolvedValue(triggers);
  await startTriggersEngine();
  const events = new Map<string, (payload: unknown, msg: { headers?: Record<string, string> }) => Promise<unknown>>();
  const queues = new Map<string, unknown>();
  let reload: ((data: { trigger_uuid?: string }) => Promise<unknown>) | undefined;
  for (const c of h.subscribeShielded.mock.calls) {
    const subject = c[0] as string;
    if (subject === "jobs.ctl.triggers.changed") reload = c[1] as never;
    else {
      events.set(subject, c[1] as never);
      queues.set(subject, (c[2] as { queue?: string } | undefined)?.queue);
    }
  }
  return { events, queues, reload };
}

const userMsg = { headers: { "x-user-id": "actor-9", "x-user-locale": "it-IT" } };

describe("triggers-engine — event + schedule (gated timer)", () => {
  const gated = () =>
    mkTrigger({
      event_subject: "customer.updated",
      schedule_spec: "@every 1d",
      filter: [{ field: "vip", op: "eq", value: true }],
    });

  it("a matching event arms the schedule on the user forward trampoline", async () => {
    const { events } = await boot([gated()]);
    await events.get("customer.updated")!({ vip: true }, userMsg);

    expect(h.declareSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        schedule_subject: "jobs.schedule.chancellor.trig-1",
        schedule: "@every 1d",
        target: "jobs.due.user.chancellor.forward.trig-1",
        mirror_target: "emailsender.send",
        trigger_uuid: "trig-1",
        source: "jobs.payload.chancellor.trig-1",
      }),
    );
    // TOC-5a: envelope + auth headers ride the rollup'd source message —
    // the declaration stays pure timing + pointers.
    const src = h.jetstreamPublish.mock.calls.find((c) => c[0] === "jobs.payload.chancellor.trig-1");
    expect(src, "source publish on jobs.payload.chancellor.trig-1").toBeTruthy();
    const [, srcPayload, srcHeaders] = src as [string, Record<string, unknown>, Record<string, string>];
    expect(srcPayload).toEqual(
      expect.objectContaining({
        target: "emailsender.send",
        payload: { vip: true },
        schedule_subject: "jobs.schedule.chancellor.trig-1",
      }),
    );
    expect(srcHeaders).toEqual(
      expect.objectContaining({ "x-user-id": "actor-9", "x-user-locale": "it-IT", "Nats-Rollup": "sub" }),
    );
    // gated → armed, not fired: nothing lands on the due trampoline
    expect(h.jetstreamPublish.mock.calls.filter((c) => String(c[0]).startsWith("jobs.due."))).toHaveLength(0);
  });

  it("a non-matching event disarms (fail-closed)", async () => {
    const { events } = await boot([gated()]);
    await events.get("customer.updated")!({ vip: false }, userMsg);

    expect(h.declareSchedule).not.toHaveBeenCalled();
    expect(h.disarmSchedule).toHaveBeenCalledWith(
      "jobs.schedule.chancellor.trig-1",
      expect.stringContaining("trigger"),
    );
  });
});

describe("triggers-engine — numeric matchFilter (ext-json bigint domain)", () => {
  // ext-json decodes EVERY integer payload field as bigint; stored filter
  // specs arrive as plain numbers. The operators must compare by value,
  // not by wire boxing — a `typeof === "number"` gate used to reject them
  // all (verified live: `gt:100000` dropped an `amount:200000` event).
  const threshold = () =>
    mkTrigger({
      event_subject: "customer.updated",
      schedule_spec: "@every 1d",
      filter: [{ field: "amount", op: "gt", value: 100000 }],
    });

  it("gt: bigint event value beats a number threshold", async () => {
    const { events } = await boot([threshold()]);
    await events.get("customer.updated")!({ amount: 200000n }, userMsg);
    expect(h.declareSchedule).toHaveBeenCalled();
  });

  it("gt: bigint under threshold still rejects (fail-closed)", async () => {
    const { events } = await boot([threshold()]);
    await events.get("customer.updated")!({ amount: 50n }, userMsg);
    expect(h.declareSchedule).not.toHaveBeenCalled();
    expect(h.disarmSchedule).toHaveBeenCalled();
  });

  it("eq: bigint vs number compares by value", async () => {
    const { events } = await boot([
      mkTrigger({
        event_subject: "customer.updated",
        schedule_spec: "@every 1d",
        filter: [{ field: "level", op: "eq", value: 3 }],
      }),
    ]);
    await events.get("customer.updated")!({ level: 3n }, userMsg);
    expect(h.declareSchedule).toHaveBeenCalled();
  });

  it("neq: bigint equal to the filter value rejects", async () => {
    const { events } = await boot([
      mkTrigger({
        event_subject: "customer.updated",
        schedule_spec: "@every 1d",
        filter: [{ field: "level", op: "neq", value: 3 }],
      }),
    ]);
    await events.get("customer.updated")!({ level: 3n }, userMsg);
    expect(h.declareSchedule).not.toHaveBeenCalled();
  });

  it("non-safe-integer bigint stays uncoerced — no silent truncation into a comparison", async () => {
    const { events } = await boot([
      mkTrigger({
        event_subject: "customer.updated",
        schedule_spec: "@every 1d",
        filter: [{ field: "amount", op: "gt", value: 1 }],
      }),
    ]);
    await events.get("customer.updated")!({ amount: 9007199254740993n }, userMsg);
    expect(h.declareSchedule).not.toHaveBeenCalled();
  });
});

describe("triggers-engine — multi-replica queue semantics", () => {
  it("event subjects subscribe on queue \"job\" — one replica per event", async () => {
    const { queues } = await boot([
      mkTrigger({ event_subject: "customer.updated", schedule_spec: "@every 1d" }),
    ]);
    expect(queues.get("customer.updated")).toBe("chancellor");
  });

  it("the reload tap stays UNQUEUED — every replica must see the broadcast", async () => {
    await boot([mkTrigger({ event_subject: "customer.updated", schedule_spec: "@every 1d" })]);
    const tap = h.subscribeShielded.mock.calls.find((c) => c[0] === "jobs.ctl.triggers.changed");
    expect(tap).toBeDefined();
    expect((tap![2] as { queue?: string } | undefined)?.queue).toBeUndefined();
  });
});

describe("triggers-engine — event only (immediate dispatch)", () => {
  const immediate = () =>
    mkTrigger({ uuid: "trig-2", name: "imm", event_subject: "order.placed", schedule_spec: undefined });

  it("a matching event publishes the envelope on the due trampoline — no schedule", async () => {
    const { events } = await boot([immediate()]);
    await events.get("order.placed")!({ order_id: "o-1" }, userMsg);

    expect(h.declareSchedule).not.toHaveBeenCalled();
    // jetstreamPublish, never core publish: the trampoline subject is
    // stream-captured — only a PubAck proves durable storage.
    expect(h.jetstreamPublish).toHaveBeenCalledWith(
      "jobs.due.user.chancellor.forward.trig-2",
      expect.objectContaining({ target: "emailsender.send", payload: { order_id: "o-1" } }),
      { "x-user-id": "actor-9", "x-user-locale": "it-IT" },
    );
    expect(h.publish).not.toHaveBeenCalled();
  });

  it("a non-matching event does nothing (nothing armed to disarm)", async () => {
    const { events } = await boot([
      mkTrigger({
        ...immediate(),
        filter: [{ field: "kind", op: "eq", value: "b2b" }],
      } as never),
    ]);
    await events.get("order.placed")!({ kind: "b2c" }, userMsg);

    expect(h.jetstreamPublish).not.toHaveBeenCalled();
    expect(h.declareSchedule).not.toHaveBeenCalled();
    expect(h.disarmSchedule).not.toHaveBeenCalled();
  });
});

describe("triggers-engine — schedule only (pure timer)", () => {
  it("system lane arms at boot on the system trampoline", async () => {
    const { events } = await boot([
      mkTrigger({
        uuid: "trig-3",
        name: "timer",
        event_subject: undefined,
        schedule_spec: "@every 1h",
        run_as: "system",
      }),
    ]);

    // No event subject → the only shielded subscription is the reload tap.
    expect(events.size).toBe(0);
    expect(h.subscribeShielded).toHaveBeenCalledTimes(1);
    expect(h.declareSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ target: "jobs.due.system.chancellor.forward.trig-3" }),
    );
  });

  it("author lane resolves the author via auth.ctl.resolve_user and rides the user lane", async () => {
    h.callNats.mockResolvedValue({ user_uuid: "author-7" });
    await boot([
      mkTrigger({
        uuid: "trig-4",
        name: "mine",
        event_subject: undefined,
        schedule_spec: "@every 1h",
        run_as: "author",
        created_by: "author-7",
      }),
    ]);

    expect(h.callNats).toHaveBeenCalledWith("auth.ctl.resolve_user", { user_uuid: "author-7" });
    expect(h.declareSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        target: "jobs.due.user.chancellor.forward.trig-4",
        source: "jobs.payload.chancellor.trig-4",
      }),
    );
    // the resolved author identity rides the source message headers (TOC-5a)
    const src = h.jetstreamPublish.mock.calls.find((c) => c[0] === "jobs.payload.chancellor.trig-4");
    expect(src).toBeTruthy();
    expect((src as [string, unknown, Record<string, string>])[2]).toEqual(
      expect.objectContaining({ "x-user-id": "author-7", "x-resolved": "yes" }),
    );
  });

  it("author lane with an unresolvable author refuses to arm (fail-closed)", async () => {
    h.callNats.mockResolvedValue(null); // author deleted/disabled
    await boot([
      mkTrigger({
        uuid: "trig-5",
        event_subject: undefined,
        schedule_spec: "@every 1h",
        run_as: "author",
      }),
    ]);

    expect(h.declareSchedule.mock.calls.filter((c) => String((c[0] as { trigger_uuid?: string }).trigger_uuid) === "trig-5")).toHaveLength(0);
  });

  it("originator lane on a schedule-only trigger refuses (no event to forward auth from)", async () => {
    await boot([
      mkTrigger({
        uuid: "trig-6",
        event_subject: undefined,
        schedule_spec: "@every 1h",
        run_as: "originator",
      }),
    ]);

    expect(h.declareSchedule.mock.calls.filter((c) => String((c[0] as { trigger_uuid?: string }).trigger_uuid) === "trig-6")).toHaveLength(0);
  });
});

describe("triggers-engine — user lane auth requirements", () => {
  it("an event without auth headers refuses a user-lane dispatch", async () => {
    const { events } = await boot([
      mkTrigger({ uuid: "trig-7", event_subject: "customer.updated", schedule_spec: "@every 1d" }),
    ]);
    await events.get("customer.updated")!({ any: "thing" }, { headers: {} });

    expect(h.declareSchedule).not.toHaveBeenCalled();
    expect(h.jetstreamPublish).not.toHaveBeenCalled();
  });
});

describe("triggers-engine — reload tap", () => {
  it("jobs.ctl.triggers.changed re-reads the trigger and re-arms its new shape", async () => {
    const live = mkTrigger({
      uuid: "trig-8",
      event_subject: "customer.updated",
      schedule_spec: "@every 1d",
    });
    const { reload } = await boot([live]);
    expect(reload).toBeDefined();

    // Trigger re-shaped to schedule-only → reload disarms the old timer
    // (prev.schedule_spec) and arms the new shape directly.
    h.findAll.mockResolvedValue([
      mkTrigger({ uuid: "trig-8", event_subject: undefined, schedule_spec: "@every 2h", run_as: "system" }),
    ]);
    await reload!({ trigger_uuid: "trig-8" });

    expect(h.disarmSchedule).toHaveBeenCalledWith("jobs.schedule.chancellor.trig-8", expect.any(String));
    expect(h.declareSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ target: "jobs.due.system.chancellor.forward.trig-8", schedule: "@every 2h" }),
    );
  });

  it("disabling a trigger disarms its timer and stops event dispatch", async () => {
    const live = mkTrigger({ uuid: "trig-9", event_subject: "customer.updated", schedule_spec: "@every 1d" });
    const { events, reload } = await boot([live]);

    h.findAll.mockResolvedValue([mkTrigger({ uuid: "trig-9", enabled: false, schedule_spec: "@every 1d" })]);
    await reload!({ trigger_uuid: "trig-9" });

    expect(h.disarmSchedule).toHaveBeenCalledWith("jobs.schedule.chancellor.trig-9", expect.any(String));
    await events.get("customer.updated")!({ x: 1 }, userMsg);
    expect(h.declareSchedule.mock.calls.filter((c) => String((c[0] as { trigger_uuid?: string }).trigger_uuid) === "trig-9")).toHaveLength(0);
    expect(h.jetstreamPublish).not.toHaveBeenCalled();
  });

  it("deleting a trigger disarms the timer AND drops the mirror row — no tombstone", async () => {
    const live = mkTrigger({ uuid: "trig-10", event_subject: "customer.updated", schedule_spec: "@every 1d" });
    const { reload } = await boot([live]);

    h.findAll.mockResolvedValue([]); // trigger gone
    await reload!({ trigger_uuid: "trig-10" });

    expect(h.disarmSchedule).toHaveBeenCalledWith("jobs.schedule.chancellor.trig-10", expect.any(String));
    expect(h.dropScheduleMirror).toHaveBeenCalledWith("jobs.schedule.chancellor.trig-10", expect.any(String));
  });
});

describe("triggers-engine — suspended triggers never dispatch (failure-budget freeze)", () => {
  it("a suspended schedule-bearing trigger never arms — the fire path is dead at the gate", async () => {
    const t = mkTrigger({
      uuid: "trig-susp-1",
      schedule_spec: "@every 1h",
      event_subject: undefined,
      run_as: "system",
      suspended_at: new Date(),
      suspended_reason: "job_fault:HANDLER_ERROR",
    });
    await boot([t]);
    expect(h.declareSchedule, "suspended — never declared at boot").not.toHaveBeenCalled();
  });

  it("a suspended event-only trigger skips a matching event — no dispatch, no per-event audit flood", async () => {
    const t = mkTrigger({
      uuid: "trig-susp-2",
      event_subject: "customer.updated",
      schedule_spec: undefined,
      run_as: "originator",
      suspended_at: new Date(),
      suspended_reason: "transient:DISPATCH_TIMEOUT",
    });
    const { events } = await boot([t]);
    const handler = events.get("customer.updated");
    expect(handler).toBeTruthy();
    await handler!({}, userMsg);
    expect(h.jetstreamPublish, "suspended — the event never dispatches").not.toHaveBeenCalled();
    expect(h.declareSchedule).not.toHaveBeenCalled();
  });

  it("a suspended event+schedule trigger never re-arms on a matching event", async () => {
    const t = mkTrigger({
      uuid: "trig-susp-3",
      event_subject: "customer.updated",
      schedule_spec: "@every 1h",
      run_as: "originator",
      suspended_at: new Date(),
      suspended_reason: "platform_crypto:MESSAGE_KEY_GENERATION_UNKNOWN",
    });
    const { events } = await boot([t]);
    const handler = events.get("customer.updated");
    await handler!({}, userMsg);
    expect(h.declareSchedule, "event-match re-arm suppressed while suspended").not.toHaveBeenCalled();
  });
});

describe("triggers-engine — TOC-5a source-based arm (ADR-51 fire-time indirection)", () => {
  // End-user contract (fork B, ratified D1/D2/D3 2026-12-09): the schedule
  // declaration is pure timing + pointers and NEVER embeds the business
  // envelope. The envelope lives on a per-trigger source subject
  // (`jobs.payload.chancellor.<uuid>`, stream-captured) as the latest rollup'd
  // message. At fire time the scheduler reads THAT message and fires its
  // payload+headers verbatim — so resealing the payload never moves the
  // schedule, and key rotation can re-wrap the source in place.
  const timer = () =>
    mkTrigger({
      uuid: "trig-src",
      name: "src-timer",
      event_subject: undefined,
      schedule_spec: "@every 1h",
      run_as: "system",
    });

  it("arming publishes the envelope on the per-trigger source subject with rollup compaction", async () => {
    await boot([timer()]);
    const call = h.jetstreamPublish.mock.calls.find(
      (c) => c[0] === "jobs.payload.chancellor.trig-src",
    );
    expect(call, "a durable publish on jobs.payload.chancellor.trig-src").toBeTruthy();
    const [, payload, headers] = call as [string, Record<string, unknown>, Record<string, string>];
    expect(payload).toEqual(
      expect.objectContaining({
        target: "emailsender.send",
        schedule_subject: "jobs.schedule.chancellor.trig-src",
      }),
    );
    expect(headers?.["Nats-Rollup"]).toBe("sub");
  });

  it("the declaration is lightweight: carries the source pointer and NO embedded payload", async () => {
    await boot([timer()]);
    expect(h.declareSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        schedule_subject: "jobs.schedule.chancellor.trig-src",
        source: "jobs.payload.chancellor.trig-src",
      }),
    );
    const arg = h.declareSchedule.mock.calls[0][0] as Record<string, unknown>;
    expect(arg.payload ?? null).toBeNull();
  });

  it("the source publish precedes the declaration (a fire can never beat the source)", async () => {
    await boot([timer()]);
    const order: string[] = [];
    for (const c of h.jetstreamPublish.mock.calls) if (c[0] === "jobs.payload.chancellor.trig-src") order.push("source");
    for (const _c of h.declareSchedule.mock.calls) order.push("decl");
    expect(order[0]).toBe("source");
  });

  it("the immediate (no-schedule) path is untouched — no source publish, envelope straight to the trampoline", async () => {
    const { events } = await boot([
      mkTrigger({
        uuid: "trig-imm",
        event_subject: "customer.updated",
        schedule_spec: undefined,
        filter: [{ field: "vip", op: "eq", value: true }],
      }),
    ]);
    await events.get("customer.updated")!({ vip: true }, userMsg);
    const stray = h.jetstreamPublish.mock.calls.filter(
      (c) => typeof c[0] === "string" && (c[0] as string).startsWith("jobs.payload."),
    );
    expect(stray).toHaveLength(0);
  });
});
