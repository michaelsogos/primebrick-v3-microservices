/**
 * run-recorder — the `jobs.result.>` governance tap + dispatched sweeper.
 *
 * The wire reality being locked down: extJsonParse decodes EVERY JSON
 * integer as `bigint` — `duration_ms`/`fire_seq` arrive as bigint, never
 * number (verified live: `Math.round(bigint)` threw "Conversion from
 * 'BigInt' to 'number' is not allowed" and every result nak-looped with
 * zero run rows written). Status vocabulary is `succeeded`/`failed` —
 * the same words `job_runs.status` and the admin stats use, verbatim.
 */
import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dalPgMock } from "./mock-dal.js";

const h = vi.hoisted(() => ({
  handler: null as null | ((data: unknown, meta: unknown) => Promise<void>),
  findAll: vi.fn(async (_entity?: unknown, _u?: unknown, _o?: unknown) => [] as unknown[]),
  add: vi.fn(async (_entity?: unknown, _row?: unknown, _o?: unknown) => ({ uuid: "run-1" })),
  update: vi.fn(async (_entity?: unknown, _row?: unknown, _o?: unknown) => ({})),
  jetstreamSubscribe: vi.fn(),
  setProcessInterval: vi.fn(),
  // No live schedule mirror by default — lineage lookup is best-effort.
  getScheduleRow: vi.fn(async (_subject?: unknown) => null as unknown),
  evaluateFailureBudget: vi.fn(async (_uuid?: unknown) => {}),
}));

vi.mock("@primebrick/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@primebrick/sdk")>()),
  logger: { done: () => {}, warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
  NatsClient: { jetstreamSubscribe: h.jetstreamSubscribe },
  dueLaneVerify: () => async () => undefined,
  setProcessInterval: h.setProcessInterval,
}));
vi.mock("@primebrick/dal-pg", async (importOriginal) =>
  dalPgMock({ findAll: h.findAll, add: h.add, update: h.update }, importOriginal),
);
vi.mock("../services/schedule-service.js", () => ({
  getScheduleRow: h.getScheduleRow,
  markScheduleFired: vi.fn(),
  evaluateFailureBudget: h.evaluateFailureBudget,
}));

const svc = await import("../services/run-recorder.js");

beforeEach(() => {
  h.handler = null;
  h.findAll.mockReset().mockResolvedValue([]);
  h.add.mockReset().mockResolvedValue({ uuid: "run-1" });
  h.update.mockReset().mockResolvedValue({});
  h.jetstreamSubscribe.mockReset().mockImplementation(async (opts: { handler: unknown }) => {
    h.handler = opts.handler as typeof h.handler;
  });
  h.getScheduleRow.mockReset().mockResolvedValue(null);
  h.evaluateFailureBudget.mockClear();
});

async function start() {
  await svc.startRunRecorder();
  if (!h.handler) throw new Error("handler not captured");
  return h.handler;
}

const meta = { subject: "jobs.result.nimue.partition-maintenance", info: { redeliveryCount: 0 } };

describe("run-recorder — own-lane direct runs (schedule_subject only)", () => {
  it("records a bigint-typed executed result — the REAL wire shape", async () => {
    const handler = await start();
    await handler(
      {
        status: "succeeded",
        schedule_subject: "jobs.schedule.ai.partition-maintenance",
        // `x-job-trigger-id` propagated onto the result — the lineage
        // survives the mirror's hard-delete by construction.
        trigger_uuid: "trig-7",
        target: "jobs.due.system.ai.partition-maintenance",
        fire_seq: 881n, // bigint — what extJsonParse actually delivers
        duration_ms: 43n, // bigint — Math.round() on this throws in Bun
        report: { maintenance_ran: true },
      },
      meta,
    );
    const row = h.add.mock.calls[0]![1] as Record<string, unknown>;
    expect(row).toMatchObject({
      schedule_subject: "jobs.schedule.ai.partition-maintenance",
      trigger_uuid: "trig-7",
      // The wire target is stamped verbatim — the column reports what the
      // handler consumed, not a parsed display fragment.
      target_subject: "jobs.due.system.ai.partition-maintenance",
      run_as: "system",
      status: "succeeded",
      duration_ms: 43n,
      fire_seq: 881n,
    });
    // No `name` column exists to stamp — the run's identity resolves
    // live through `trigger`. `service_code` is dropped too —
    // `created_by` owns executor provenance.
    expect(row).not.toHaveProperty("name");
    expect(row).not.toHaveProperty("service_code");
    expect(row.report).toEqual({ maintenance_ran: true });
  });

  it("stamps trigger_uuid + schedule_uuid from the live schedule row when one resolves", async () => {
    h.getScheduleRow.mockResolvedValue({ trigger_uuid: "trig-7", uuid: "sched-3" } as never);
    const handler = await start();
    await handler(
      {
        status: "succeeded",
        schedule_subject: "jobs.schedule.ai.partition-maintenance",
        target: "jobs.due.system.ai.partition-maintenance",
      },
      meta,
    );
    expect(h.getScheduleRow).toHaveBeenCalledWith("jobs.schedule.ai.partition-maintenance");
    const row = h.add.mock.calls[0]![1] as Record<string, unknown>;
    expect(row.trigger_uuid).toBe("trig-7");
    expect(row.schedule_uuid).toBe("sched-3");
    expect(row).not.toHaveProperty("name");
  });

  it("a result that can prove no trigger lineage is dropped — never an unlinked row", async () => {
    const handler = await start();
    // No trigger_uuid on the wire, and the schedule mirror is gone —
    // the execution ran outside dispatch lineage, so it is not a job run.
    await handler(
      {
        status: "succeeded",
        schedule_subject: "jobs.schedule.ai.partition-maintenance",
        target: "jobs.due.system.ai.partition-maintenance",
      },
      meta,
    );
    expect(h.add).not.toHaveBeenCalled();
  });

  it("an unknown callable error_code coerces to EXECUTION_ERROR preserving the original", async () => {
    const handler = await start();
    await handler(
      {
        status: "failed",
        schedule_subject: "jobs.schedule.ai.partition-maintenance",
        trigger_uuid: "trig-7",
        target: "jobs.due.system.ai.partition-maintenance",
        error_code: "PG_DEADLOCK_X9",
        error_detail: "serialization failure",
      },
      meta,
    );
    const row = h.add.mock.calls[0]![1] as Record<string, unknown>;
    // The enum is closed — unmapped codes never reach the badge column;
    // the original wire code survives at the head of error_detail.
    expect(row.error_code).toBe("EXECUTION_ERROR");
    expect(row.error_detail).toContain("PG_DEADLOCK_X9");
    expect(row.error_detail).toContain("serialization failure");
  });

  it("a failed result lands error fields verbatim", async () => {
    const handler = await start();
    await handler(
      {
        status: "failed",
        schedule_subject: "jobs.schedule.ai.partition-maintenance",
        trigger_uuid: "trig-7",
        target: "jobs.due.system.ai.partition-maintenance",
        error_code: "HANDLER_ERROR",
        error_detail: "pg down",
        duration_ms: 12n,
      },
      meta,
    );
    const row = h.add.mock.calls[0]![1] as Record<string, unknown>;
    expect(row.status).toBe("failed");
    expect(row.error_code).toBe("HANDLER_ERROR");
    expect(row.error_detail).toBe("pg down");
  });

  it("trampoline results (chancellor.forward.*) are skipped — forwarder owns that row", async () => {
    const handler = await start();
    await handler(
      {
        status: "succeeded",
        target: "jobs.due.system.chancellor.forward.abc-123",
        schedule_subject: "jobs.schedule.chancellor.abc-123",
      },
      meta,
    );
    expect(h.add).not.toHaveBeenCalled();
    expect(h.update).not.toHaveBeenCalled();
  });
});

describe("run-recorder — transport-terminal failures on trampoline subjects", () => {
  // A decrypt/security failure on the due trampoline happens BEFORE the
  // forwarder handler exists: no forwarder-owned row can ever appear, so
  // the recorder must own the visibility itself instead of skipping.
  const POISON_UUID = "01a22462-e24f-7513-af7f-edf0ae6a6f35";
  const TRAMPOLINE = `jobs.due.system.chancellor.forward.${POISON_UUID}`;
  const SCHEDULE = `jobs.schedule.chancellor.${POISON_UUID}`;
  const forwardMeta = { subject: `jobs.result.chancellor.forward.${POISON_UUID}`, info: { redeliveryCount: 0 } };

  it("transport-decrypt-failure-on-trampoline-is-recorded — normalized badge, precise wire detail preserved", async () => {
    h.getScheduleRow.mockResolvedValue({ trigger_uuid: POISON_UUID, uuid: "sched-9" } as never);
    const handler = await start();
    await handler(
      {
        status: "failed",
        error_code: "MESSAGE_KEY_GENERATION_UNKNOWN",
        error_detail: "MESSAGE_KEY_GENERATION_UNKNOWN: no key available for generation 37",
        schedule_subject: SCHEDULE,
        target: TRAMPOLINE,
        fire_seq: 278912n,
      },
      forwardMeta,
    );
    expect(h.add).toHaveBeenCalledTimes(1);
    const row = h.add.mock.calls[0]![1] as Record<string, unknown>;
    expect(row.status).toBe("failed");
    // TIC-6 freeze: the crypto codes are IN the closed vocabulary now —
    // recorded VERBATIM so the failure budget can classify platform_crypto
    // (a normalized EXECUTION_ERROR would destroy the restore routing).
    expect(row.error_code).toBe("MESSAGE_KEY_GENERATION_UNKNOWN");
    expect(row.error_detail).toContain("no key available for generation 37");
    expect(row.trigger_uuid).toBe(POISON_UUID);
    expect(row.schedule_uuid).toBe("sched-9");
    expect(row.schedule_subject).toBe(SCHEDULE);
    // The honest consumed subject is the trampoline — the sealed callable
    // target is unknowable and must never be guessed.
    expect(row.target_subject).toBe(TRAMPOLINE);
    expect(row.fire_seq).toBe(278912n);
    expect(row.run_as).toBe("system");
  });

  it("delivery-exhausted-on-trampoline-is-recorded — budget-exhaustion failures are transport-terminal and must not vanish", async () => {
    h.getScheduleRow.mockResolvedValue({ trigger_uuid: POISON_UUID, uuid: "sched-9" } as never);
    const handler = await start();
    await handler(
      {
        status: "failed",
        error_code: "MESSAGE_DELIVERY_EXHAUSTED",
        error_detail: "MESSAGE_DELIVERY_EXHAUSTED: delivery budget exhausted after 5 deliveries — last error: deterministic boom",
        schedule_subject: SCHEDULE,
        target: TRAMPOLINE,
        fire_seq: 278912n,
      },
      forwardMeta,
    );
    expect(h.add).toHaveBeenCalledTimes(1);
    const row = h.add.mock.calls[0]![1] as Record<string, unknown>;
    expect(row.status).toBe("failed");
    // D8/GAP-2 (ratified): the exhaustion is a first-class terminal state —
    // recorded VERBATIM, never demoted to EXECUTION_ERROR. Declared spec
    // maintenance: replaces the pre-D8 lossy-normalization assertion.
    expect(row.error_code).toBe("MESSAGE_DELIVERY_EXHAUSTED");
    expect(row.error_detail).toContain("deterministic boom");
    expect(row.trigger_uuid).toBe(POISON_UUID);
    expect(row.schedule_subject).toBe(SCHEDULE);
    expect(row.target_subject).toBe(TRAMPOLINE);
    expect(row.fire_seq).toBe(278912n);
  });

  it("lineage-survives-missing-mirror — the trigger uuid derives from the trampoline subject tail", async () => {
    // Default mock: no schedule mirror row. The forwarder never ran, so no
    // forwarder-stamped trigger header exists either — the subject tail is
    // the only lineage left, and the row must still be recorded.
    const handler = await start();
    await handler(
      {
        status: "failed",
        error_code: "MESSAGE_KEY_GENERATION_UNKNOWN",
        error_detail: "MESSAGE_KEY_GENERATION_UNKNOWN: no key available for generation 37",
        schedule_subject: SCHEDULE,
        target: TRAMPOLINE,
        fire_seq: 278912n,
      },
      forwardMeta,
    );
    expect(h.add).toHaveBeenCalledTimes(1);
    const row = h.add.mock.calls[0]![1] as Record<string, unknown>;
    expect(row.trigger_uuid).toBe(POISON_UUID);
    expect(row.schedule_uuid).toBeUndefined();
    expect(row.status).toBe("failed");
  });

  it("legacy-umbrella-decrypt-result-stays-skipped — MESSAGE_DECRYPT_FAILED on a trampoline records nothing", async () => {
    // The umbrella code could historically be emitted BEFORE terminal proof
    // (unproven transient failures) — treating it as terminal would record
    // false rows for fires that later succeed. It stays skipped.
    const handler = await start();
    await handler(
      {
        status: "failed",
        error_code: "MESSAGE_DECRYPT_FAILED",
        error_detail: "MESSAGE_KEY_GENERATION_UNKNOWN: no key available for generation 37",
        schedule_subject: SCHEDULE,
        target: TRAMPOLINE,
        fire_seq: 278912n,
      },
      forwardMeta,
    );
    expect(h.add).not.toHaveBeenCalled();
    expect(h.update).not.toHaveBeenCalled();
  });

  it("terminal-transport-security-failures-are-recorded — plaintext/integrity trampoline rejections follow the same path", async () => {
    const handler = await start();
    for (const error_code of ["MESSAGE_PLAINTEXT_REJECTED", "MESSAGE_INTEGRITY_VIOLATION"] as const) {
      h.add.mockClear();
      await handler(
        {
          status: "failed",
          error_code,
          error_detail: `${error_code}: transport rejected the message before any handler existed`,
          schedule_subject: SCHEDULE,
          target: TRAMPOLINE,
          fire_seq: 300000n,
        },
        forwardMeta,
      );
      expect(h.add, `${error_code} must produce a visible failed row`).toHaveBeenCalledTimes(1);
      const row = h.add.mock.calls[0]![1] as Record<string, unknown>;
      expect(row.status).toBe("failed");
      // TIC-6 freeze — verbatim, same platform_crypto preservation as above.
      expect(row.error_code).toBe(error_code);
      expect(row.error_detail).toContain(error_code);
      expect(row.trigger_uuid).toBe(POISON_UUID);
    }
  });

  it("a succeeded trampoline hop is still skipped even next to terminal transport failures", async () => {
    const handler = await start();
    await handler(
      {
        status: "succeeded",
        target: TRAMPOLINE,
        schedule_subject: SCHEDULE,
      },
      forwardMeta,
    );
    expect(h.add).not.toHaveBeenCalled();
    expect(h.update).not.toHaveBeenCalled();
  });
});

describe("run-recorder — forwarder-correlated runs (run_id)", () => {
  it("updates the dispatched row — bigint duration_ms from the wire", async () => {
    h.findAll.mockResolvedValue([{ uuid: "run-9", version: 2 }]);
    const handler = await start();
    await handler(
      {
        status: "succeeded",
        run_id: "run-9",
        duration_ms: 120n,
        fire_seq: 900n,
        report: { sent: 1 },
      },
      meta,
    );
    const row = h.update.mock.calls[0]![1] as Record<string, unknown>;
    expect(row).toMatchObject({
      uuid: "run-9",
      status: "succeeded",
      duration_ms: 120n,
      fire_seq: 900n,
      version: 2,
    });
    expect(h.add).not.toHaveBeenCalled();
  });

  it("an unknown run_id still records when the propagated trigger lineage resolves", async () => {
    h.findAll.mockResolvedValue([]);
    const handler = await start();
    await handler(
      { status: "succeeded", run_id: "ghost", trigger_uuid: "trig-7", target: "emailsender.send" },
      meta,
    );
    const row = h.add.mock.calls[0]![1] as Record<string, unknown>;
    expect(row.trigger_uuid).toBe("trig-7");
    expect(row).not.toHaveProperty("name");
  });

  it("an unknown run_id with no other lineage is dropped", async () => {
    h.findAll.mockResolvedValue([]);
    const handler = await start();
    await handler(
      { status: "succeeded", run_id: "ghost", target: "emailsender.send" },
      meta,
    );
    expect(h.add).not.toHaveBeenCalled();
  });

  it("a result with neither run_id nor schedule_subject is dropped with a warn", async () => {
    const handler = await start();
    await handler({ status: "succeeded", target: "emailsender.send" }, meta);
    expect(h.add).not.toHaveBeenCalled();
    expect(h.update).not.toHaveBeenCalled();
  });
});

describe("run-recorder — dispatched sweeper", () => {
  it("flips stale dispatched rows to lost with DISPATCH_TIMEOUT", async () => {
    h.findAll.mockResolvedValue([{ uuid: "old-run", trigger_uuid: "trig-7", version: 1 }]);
    await svc.startRunRecorder();
    // The sweeper is registered via setProcessInterval — invoke it directly.
    const sweep = h.setProcessInterval.mock.calls[0]![2] as () => Promise<void>;
    await sweep();
    const row = h.update.mock.calls[0]![1] as Record<string, unknown>;
    expect(row).toMatchObject({ uuid: "old-run", status: "lost", error_code: "DISPATCH_TIMEOUT" });
  });
});

describe("run-recorder — failure-budget wiring + vocabulary gap closures", () => {
  it("AUTH_USER_CONTEXT_MISSING is recorded VERBATIM — the class survives (GAP-1)", async () => {
    const handler = await start();
    await handler(
      {
        status: "failed",
        error_code: "AUTH_USER_CONTEXT_MISSING",
        error_detail: "No user identity in the verified request",
        schedule_subject: "jobs.schedule.chancellor.trig-9",
        trigger_uuid: "trig-9",
        target: "crm.emit_fake_event",
        fire_seq: 5n,
      },
      meta,
    );
    const row = h.add.mock.calls[0]![1] as Record<string, unknown>;
    expect(row.error_code, "never normalized away — the closed vocabulary carries it").toBe("AUTH_USER_CONTEXT_MISSING");
  });

  it("a terminal failure recording evaluates the trigger's failure budget", async () => {
    const handler = await start();
    await handler(
      {
        status: "failed",
        error_code: "HANDLER_ERROR",
        error_detail: "boom",
        schedule_subject: "jobs.schedule.chancellor.trig-9",
        trigger_uuid: "trig-9",
        target: "emailsender.send",
        fire_seq: 6n,
      },
      meta,
    );
    expect(h.evaluateFailureBudget, "the budget hook fires on terminal failure").toHaveBeenCalledWith("trig-9");
  });

  it("a succeeded result never evaluates the budget — the chain is broken by construction", async () => {
    const handler = await start();
    await handler(
      {
        status: "succeeded",
        schedule_subject: "jobs.schedule.chancellor.trig-9",
        trigger_uuid: "trig-9",
        target: "emailsender.send",
        fire_seq: 7n,
      },
      meta,
    );
    expect(h.evaluateFailureBudget).not.toHaveBeenCalled();
  });

  it("the lost-sweep evaluates the budget per lost run — DISPATCH_TIMEOUT counts", async () => {
    h.findAll.mockResolvedValue([{ uuid: "run-lost-1", version: 1n, status: "dispatched", trigger_uuid: "trig-lost", created_at: new Date(Date.now() - 3600_000) }]);
    await svc.startRunRecorder();
    const sweeper = h.setProcessInterval.mock.calls.find((c) => c[0] === "job-run-sweeper");
    expect(sweeper).toBeTruthy();
    await (sweeper![2] as () => Promise<void>)();
    expect(h.evaluateFailureBudget).toHaveBeenCalledWith("trig-lost");
  });
});
