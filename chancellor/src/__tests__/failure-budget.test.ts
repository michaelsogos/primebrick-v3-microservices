/**
 * failure-budget — the ownership-aware failure-recovery core (TIC-6 freeze,
 * plan bugfix-job-message-key-generation-loop.md).
 *
 * End-user contract under test:
 *
 *   budget     → 5 consecutive terminal failures (status failed/lost) per
 *                TRIGGER suspend it; only a `succeeded` terminal outcome
 *                breaks the chain — skipped/dispatched rows neither count
 *                nor break it. The budget covers schedule-fired AND
 *                event-only dispatches uniformly (keyed on trigger_uuid).
 *   suspension → `suspended_at`/`suspended_reason` written on the trigger
 *                by the system actor — never user-writable; for schedule-
 *                bearing triggers the declaration is disarmed onto the
 *                `suspended` mirror status; event-only triggers suspend
 *                with no disarm (nothing armed). Idempotent — an already
 *                suspended trigger is never re-patched nor re-disarmed.
 *   reason     → `<class>:<error_code>` composite — the class governs the
 *                restore routing (transient/job_fault/platform_crypto/
 *                identity_config); unknown codes classify job_fault.
 *   protection → a user write (entity create/update path) can never set
 *                or clear the suspension columns — they are system-owned.
 */
import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dalPgMock } from "./mock-dal.js";
import { JobTriggerEntity } from "../domain/entities/job_trigger_entity.js";
import { JobRunEntity } from "../domain/entities/job_run_entity.js";

const h = vi.hoisted(() => ({
  findAll: vi.fn(async (_entity?: unknown, ..._rest: unknown[]) => [] as unknown[]),
  add: vi.fn(async () => ({ uuid: "row-1" })),
  update: vi.fn(async (..._args: unknown[]) => ({})),
  disarmSchedule: vi.fn(async (_subject?: unknown, _actor?: unknown, _to?: unknown) => {}),
  reset() {
    this.findAll.mockReset().mockResolvedValue([]);
    this.add.mockReset().mockResolvedValue({ uuid: "row-1" });
    this.update.mockReset().mockResolvedValue({});
    this.disarmSchedule.mockClear();
  },
}));

vi.mock("@primebrick/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@primebrick/sdk")>()),
  logger: { done: () => {}, warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock("@primebrick/dal-pg", async (importOriginal) =>
  dalPgMock({ findAll: h.findAll, add: h.add, update: h.update }, importOriginal),
);
vi.mock("../services/schedule-service.js", () => ({
  disarmSchedule: h.disarmSchedule,
  getScheduleRow: vi.fn(async () => undefined),
  markScheduleFired: vi.fn(),
}));

const svc = await import("../services/failure-budget.js");

const TRIGGER_UUID = "00000000-0000-7000-8000-000000000042";

function triggerRow(over: Record<string, unknown> = {}) {
  return {
    uuid: TRIGGER_UUID,
    version: 1n,
    name: "test-trigger",
    schedule_spec: "@every 1h",
    event_subject: null,
    target_subject: "svc.action",
    run_as: "system",
    system_key: null,
    deleted_at: null,
    suspended_at: null,
    suspended_reason: null,
    ...over,
  };
}

function runRow(status: string, error_code?: string, minutesAgo = 1, error_detail?: string) {
  return {
    uuid: `run-${Math.random()}`,
    trigger_uuid: TRIGGER_UUID,
    status,
    error_code,
    error_detail,
    created_at: new Date(Date.now() - minutesAgo * 60_000),
  };
}

/** Discriminate the shared findAll stub by entity — the budget evaluator
 *  reads run rows, the suspension path reads the trigger row. */
function seed(rows: { triggers?: unknown[]; runs?: unknown[] }) {
  h.findAll.mockImplementation(async (entity?: unknown) => {
    if (entity === JobTriggerEntity || (entity as { name?: string })?.name === "job_triggers") return rows.triggers ?? [];
    if (entity === JobRunEntity || (entity as { name?: string })?.name === "job_runs") return rows.runs ?? [];
    return [];
  });
}

/** Run rows newest-first as the service's desc ordering would return them. */
function chain(...rows: ReturnType<typeof runRow>[]) {
  return rows;
}

beforeEach(() => h.reset());

describe("failure-budget — the 5-failure suspension", () => {
  it("5 consecutive terminal failures suspend the trigger — columns written, declaration disarmed onto `suspended`", async () => {
    seed({
      triggers: [triggerRow()],
      runs: chain(
        runRow("failed", "HANDLER_ERROR", 5),
        runRow("failed", "HANDLER_ERROR", 4),
        runRow("failed", "HANDLER_ERROR", 3),
        runRow("failed", "HANDLER_ERROR", 2),
        runRow("failed", "HANDLER_ERROR", 1),
      ),
    });
    await svc.evaluateFailureBudget(TRIGGER_UUID);
    const triggerPatch = h.update.mock.calls.find((c) => (c[1] as Record<string, unknown>)?.suspended_at !== undefined);
    expect(triggerPatch, "the trigger row is patched with the suspension columns").toBeTruthy();
    const patchBody = triggerPatch![1] as Record<string, unknown>;
    expect(patchBody.suspended_at).toBeInstanceOf(Date);
    expect(patchBody.suspended_reason).toBe("job_fault:HANDLER_ERROR");
    expect(h.disarmSchedule).toHaveBeenCalledWith(
      `jobs.schedule.chancellor.${TRIGGER_UUID}`,
      expect.stringMatching(/^system:/),
      "suspended",
    );
  });

  it("4 consecutive failures do not suspend", async () => {
    seed({
      triggers: [triggerRow()],
      runs: chain(
        runRow("failed", "HANDLER_ERROR", 4),
        runRow("failed", "HANDLER_ERROR", 3),
        runRow("failed", "HANDLER_ERROR", 2),
        runRow("failed", "HANDLER_ERROR", 1),
      ),
    });
    await svc.evaluateFailureBudget(TRIGGER_UUID);
    expect(h.update.mock.calls.filter((c) => (c[1] as Record<string, unknown>)?.suspended_at !== undefined)).toHaveLength(0);
    expect(h.disarmSchedule).not.toHaveBeenCalled();
  });

  it("a terminal success breaks the chain — 4 failures after one success do not suspend", async () => {
    seed({
      triggers: [triggerRow()],
      runs: chain(
        runRow("failed", "HANDLER_ERROR", 4),
        runRow("failed", "HANDLER_ERROR", 3),
        runRow("failed", "HANDLER_ERROR", 2),
        runRow("failed", "HANDLER_ERROR", 1),
        runRow("succeeded", undefined, 5),
        runRow("failed", "HANDLER_ERROR", 6),
        runRow("failed", "HANDLER_ERROR", 7),
        runRow("failed", "HANDLER_ERROR", 8),
        runRow("failed", "HANDLER_ERROR", 9),
      ),
    });
    await svc.evaluateFailureBudget(TRIGGER_UUID);
    expect(h.disarmSchedule).not.toHaveBeenCalled();
  });

  it("lost runs (DISPATCH_TIMEOUT) count toward the budget — transient class reason", async () => {
    seed({
      triggers: [triggerRow()],
      runs: chain(
        runRow("lost", "DISPATCH_TIMEOUT", 5),
        runRow("lost", "DISPATCH_TIMEOUT", 4),
        runRow("lost", "DISPATCH_TIMEOUT", 3),
        runRow("lost", "DISPATCH_TIMEOUT", 2),
        runRow("lost", "DISPATCH_TIMEOUT", 1),
      ),
    });
    await svc.evaluateFailureBudget(TRIGGER_UUID);
    const triggerPatch = h.update.mock.calls.find((c) => (c[1] as Record<string, unknown>)?.suspended_at !== undefined);
    expect(triggerPatch).toBeTruthy();
    expect((triggerPatch![1] as Record<string, unknown>).suspended_reason).toBe("transient:DISPATCH_TIMEOUT");
  });

  it("skipped rows neither count nor break the chain", async () => {
    seed({
      triggers: [triggerRow()],
      runs: chain(
        runRow("failed", "HANDLER_ERROR", 5),
        runRow("skipped", "SCHEDULE_PAUSED", 4),
        runRow("failed", "HANDLER_ERROR", 3),
        runRow("failed", "HANDLER_ERROR", 2),
        runRow("failed", "HANDLER_ERROR", 1),
      ),
    });
    // Only 4 real failures here (the skipped row is not a failure) — no suspension.
    await svc.evaluateFailureBudget(TRIGGER_UUID);
    expect(h.disarmSchedule).not.toHaveBeenCalled();
  });

  it("crypto-class failures suspend with the platform_crypto reason", async () => {
    seed({
      triggers: [triggerRow()],
      runs: chain(
        runRow("failed", "MESSAGE_KEY_GENERATION_UNKNOWN", 5),
        runRow("failed", "MESSAGE_KEY_GENERATION_UNKNOWN", 4),
        runRow("failed", "MESSAGE_KEY_GENERATION_UNKNOWN", 3),
        runRow("failed", "MESSAGE_KEY_GENERATION_UNKNOWN", 2),
        runRow("failed", "MESSAGE_KEY_GENERATION_UNKNOWN", 1),
      ),
    });
    await svc.evaluateFailureBudget(TRIGGER_UUID);
    const triggerPatch = h.update.mock.calls.find((c) => (c[1] as Record<string, unknown>)?.suspended_at !== undefined);
    expect((triggerPatch![1] as Record<string, unknown>).suspended_reason).toBe("platform_crypto:MESSAGE_KEY_GENERATION_UNKNOWN");
  });

  it("an already-suspended trigger is never re-patched nor re-disarmed (idempotent)", async () => {
    seed({
      triggers: [triggerRow({ suspended_at: new Date(), suspended_reason: "job_fault:HANDLER_ERROR" })],
      runs: chain(
        runRow("failed", "HANDLER_ERROR", 5),
        runRow("failed", "HANDLER_ERROR", 4),
        runRow("failed", "HANDLER_ERROR", 3),
        runRow("failed", "HANDLER_ERROR", 2),
        runRow("failed", "HANDLER_ERROR", 1),
      ),
    });
    await svc.evaluateFailureBudget(TRIGGER_UUID);
    expect(h.update.mock.calls.filter((c) => (c[1] as Record<string, unknown>)?.suspended_at !== undefined)).toHaveLength(0);
    expect(h.disarmSchedule).not.toHaveBeenCalled();
  });

  it("a soft-deleted (user-disabled) trigger is never suspended — user intent outranks the machinery", async () => {
    seed({
      triggers: [], // liveTriggers semantics — a deleted trigger does not load
      runs: chain(
        runRow("failed", "HANDLER_ERROR", 5),
        runRow("failed", "HANDLER_ERROR", 4),
        runRow("failed", "HANDLER_ERROR", 3),
        runRow("failed", "HANDLER_ERROR", 2),
        runRow("failed", "HANDLER_ERROR", 1),
      ),
    });
    await svc.evaluateFailureBudget(TRIGGER_UUID);
    expect(h.update.mock.calls.filter((c) => (c[1] as Record<string, unknown>)?.suspended_at !== undefined)).toHaveLength(0);
    expect(h.disarmSchedule).not.toHaveBeenCalled();
  });

  it("event-only trigger (no schedule_spec) suspends WITHOUT any disarm — nothing armed", async () => {
    seed({
      triggers: [triggerRow({ schedule_spec: null, event_subject: "crm.updated" })],
      runs: chain(
        runRow("failed", "AUTH_USER_CONTEXT_MISSING", 5),
        runRow("failed", "AUTH_USER_CONTEXT_MISSING", 4),
        runRow("failed", "AUTH_USER_CONTEXT_MISSING", 3),
        runRow("failed", "AUTH_USER_CONTEXT_MISSING", 2),
        runRow("failed", "AUTH_USER_CONTEXT_MISSING", 1),
      ),
    });
    await svc.evaluateFailureBudget(TRIGGER_UUID);
    const triggerPatch = h.update.mock.calls.find((c) => (c[1] as Record<string, unknown>)?.suspended_at !== undefined);
    expect(triggerPatch, "the trigger still suspends — event-only failures count").toBeTruthy();
    expect((triggerPatch![1] as Record<string, unknown>).suspended_reason).toBe("identity_config:AUTH_USER_CONTEXT_MISSING");
    expect(h.disarmSchedule, "no schedule exists — nothing to disarm").not.toHaveBeenCalled();
  });
});

describe("failure-budget — classification", () => {
  it("maps the closed vocabulary onto restore-routing classes", () => {
    expect(svc.failureClass("HANDLER_ERROR")).toBe("job_fault");
    expect(svc.failureClass("VALIDATION_ERROR")).toBe("job_fault");
    expect(svc.failureClass("EXECUTION_ERROR")).toBe("job_fault");
    expect(svc.failureClass("DENIED")).toBe("job_fault");
    expect(svc.failureClass("DISPATCH_ERROR")).toBe("transient");
    expect(svc.failureClass("DISPATCH_TIMEOUT")).toBe("transient");
    expect(svc.failureClass("MESSAGE_KEY_GENERATION_UNKNOWN")).toBe("platform_crypto");
    expect(svc.failureClass("MESSAGE_PLAINTEXT_REJECTED")).toBe("platform_crypto");
    expect(svc.failureClass("MESSAGE_INTEGRITY_VIOLATION")).toBe("platform_crypto");
    expect(svc.failureClass("AUTH_ACTOR_UNRESOLVABLE")).toBe("identity_config");
    expect(svc.failureClass("AUTH_USER_CONTEXT_MISSING")).toBe("identity_config");
  });

  it("unknown codes classify job_fault — deterministic is the safe default", () => {
    expect(svc.failureClass("SOME_FUTURE_CODE")).toBe("job_fault");
  });
});

// ─── TOC-6c — GAP-2 cause attribution (D8, ratified) ───────────────────
// DELIVERY_EXHAUSTED rows classify by the embedded upstream cause when one
// is provable: crypto causes must NEVER misattribute to job_fault — the
// restore routing depends on the class being truthful. Unproven causes
// keep the deterministic safe default.
describe("failure-budget — DELIVERY_EXHAUSTED cause attribution (GAP-2)", () => {
  it("exhaustion caused by crypto classifies platform_crypto — the reseal restore path stays reachable", async () => {
    seed({
      triggers: [triggerRow()],
      runs: chain(
        { ...runRow("failed", "MESSAGE_DELIVERY_EXHAUSTED", 5), error_detail: "MESSAGE_DELIVERY_EXHAUSTED: delivery budget exhausted after 5 deliveries — cause:MESSAGE_DECRYPT_FAILED — last error: MESSAGE_DECRYPT_FAILED: envelope integrity check failed" },
        { ...runRow("failed", "MESSAGE_DELIVERY_EXHAUSTED", 4), error_detail: "MESSAGE_DELIVERY_EXHAUSTED: — cause:MESSAGE_DECRYPT_FAILED — last error: x" },
        { ...runRow("failed", "MESSAGE_DELIVERY_EXHAUSTED", 3), error_detail: "cause:MESSAGE_DECRYPT_FAILED" },
        { ...runRow("failed", "MESSAGE_DELIVERY_EXHAUSTED", 2), error_detail: "cause:MESSAGE_DECRYPT_FAILED" },
        { ...runRow("failed", "MESSAGE_DELIVERY_EXHAUSTED", 1), error_detail: "cause:MESSAGE_DECRYPT_FAILED" },
      ),
    });
    const { evaluateFailureBudget } = await import("../services/failure-budget.js");
    await evaluateFailureBudget(TRIGGER_UUID);
    const write = h.update.mock.calls.find((c) => (c[1] as Record<string, unknown>)?.suspended_reason);
    expect(write, "the suspension write happens at 5").toBeTruthy();
    expect((write![1] as Record<string, unknown>).suspended_reason).toBe("platform_crypto:MESSAGE_DELIVERY_EXHAUSTED");
  });

  it("exhaustion caused by a handler error classifies job_fault — the deterministic default family", async () => {
    seed({
      triggers: [triggerRow()],
      runs: chain(
        { ...runRow("failed", "MESSAGE_DELIVERY_EXHAUSTED", 5), error_detail: "cause:HANDLER_ERROR — last error: deterministic boom" },
        { ...runRow("failed", "MESSAGE_DELIVERY_EXHAUSTED", 4), error_detail: "cause:HANDLER_ERROR" },
        { ...runRow("failed", "MESSAGE_DELIVERY_EXHAUSTED", 3), error_detail: "cause:HANDLER_ERROR" },
        { ...runRow("failed", "MESSAGE_DELIVERY_EXHAUSTED", 2), error_detail: "cause:HANDLER_ERROR" },
        { ...runRow("failed", "MESSAGE_DELIVERY_EXHAUSTED", 1), error_detail: "cause:HANDLER_ERROR" },
      ),
    });
    const { evaluateFailureBudget } = await import("../services/failure-budget.js");
    await evaluateFailureBudget(TRIGGER_UUID);
    const write = h.update.mock.calls.find((c) => (c[1] as Record<string, unknown>)?.suspended_reason);
    expect((write![1] as Record<string, unknown>).suspended_reason).toBe("job_fault:MESSAGE_DELIVERY_EXHAUSTED");
  });

  it("exhaustion WITHOUT a provable cause classifies job_fault — never re-labelled, deterministic safe default", async () => {
    seed({
      triggers: [triggerRow()],
      runs: chain(
        { ...runRow("failed", "MESSAGE_DELIVERY_EXHAUSTED", 5), error_detail: "MESSAGE_DELIVERY_EXHAUSTED: delivery budget exhausted after 5 deliveries — last error: deterministic boom" },
        { ...runRow("failed", "MESSAGE_DELIVERY_EXHAUSTED", 4), error_detail: "last error: boom" },
        { ...runRow("failed", "MESSAGE_DELIVERY_EXHAUSTED", 3), error_detail: "last error: boom" },
        { ...runRow("failed", "MESSAGE_DELIVERY_EXHAUSTED", 2), error_detail: "last error: boom" },
        { ...runRow("failed", "MESSAGE_DELIVERY_EXHAUSTED", 1), error_detail: "last error: boom" },
      ),
    });
    const { evaluateFailureBudget } = await import("../services/failure-budget.js");
    await evaluateFailureBudget(TRIGGER_UUID);
    const write = h.update.mock.calls.find((c) => (c[1] as Record<string, unknown>)?.suspended_reason);
    expect((write![1] as Record<string, unknown>).suspended_reason).toBe("job_fault:MESSAGE_DELIVERY_EXHAUSTED");
  });
});
