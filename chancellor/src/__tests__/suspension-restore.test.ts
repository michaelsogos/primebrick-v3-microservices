/**
 * suspension-restore — the reason-aware restore paths (TOC-6b, freeze matrix
 * ratified ALL-A 2026-12-08). End-user contract under test:
 *
 *   transient / job_fault / platform_crypto
 *     → AUTO-restore when the target service re-registers (the
 *       `service.register` broadcast tap — R.50: no beacon involved): the
 *       suspension columns clear and the
 *       trigger re-arms. Safe by construction — suspended is system-owned,
 *       the system only ever undoes its own action. For crypto the re-arm
 *       IS curative (re-declaring re-seals with the current generation).
 *   job_fault module-owned
 *     → ALSO auto-restore on materialize contract-change: the fix travels
 *       via release, the drifted code-owned write is the signal.
 *   identity_config
 *     → NEVER auto, NEVER bare-resume (ratified D11-A): editing the trigger
 *       configuration IS the cure — the edit clears the suspension. A bare
 *       enable/resume is rejected with guidance.
 *   manual
 *     → enable/resume on a transient|job_fault|platform_crypto suspension
 *       clears the columns and re-arms — the user's deliberate act.
 *   invariant
 *     → a non-suspended trigger is never touched by any restore path; a
 *       suspended trigger whose target service is DIFFERENT never restores
 *       on the wrong service's re-registration.
 */
import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dalPgMock } from "./mock-dal.js";
import { JobTriggerEntity } from "../domain/entities/job_trigger_entity.js";

const h = vi.hoisted(() => ({
  findAll: vi.fn(async (_entity?: unknown, ..._rest: unknown[]) => [] as unknown[]),
  update: vi.fn(async (..._args: unknown[]) => ({})),
  add: vi.fn(async () => ({ uuid: "row-1" })),
  publishTriggerChanged: vi.fn(),
  refreshTrigger: vi.fn(async (_uuid?: unknown) => {}),
  reset() {
    this.findAll.mockReset().mockResolvedValue([]);
    this.update.mockReset().mockResolvedValue({});
    this.add.mockReset().mockResolvedValue({ uuid: "row-1" });
    this.publishTriggerChanged.mockClear();
    this.refreshTrigger.mockClear().mockResolvedValue(undefined);
  },
}));

vi.mock("@primebrick/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@primebrick/sdk")>()),
  logger: { done: () => {}, warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock("@primebrick/dal-pg", async (importOriginal) =>
  dalPgMock({ findAll: h.findAll, add: h.add, update: h.update }, importOriginal),
);
vi.mock("../modules/jobs/jobs.service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../modules/jobs/jobs.service.js")>()),
  publishTriggerChanged: h.publishTriggerChanged,
}));
vi.mock("../services/callable-catalog.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/callable-catalog.js")>()),
  callableSubjectKnown: async (s: string) => s === "emailsender.send" || s === "crm.emit_fake_event",
  callablePayloadSchema: async () => undefined,
  emitSubjectKnown: async (s: string) => s === "customer.updated",
  emitDeclFor: async () => undefined,
  subjectCoveredBy: () => false,
}));
vi.mock("../services/triggers-engine.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/triggers-engine.js")>()),
  refreshTrigger: h.refreshTrigger,
}));

const svc = await import("../services/suspension-restore.js");

const UUID = "00000000-0000-7000-8000-0000000000aa";

function suspendedTrigger(over: Record<string, unknown> = {}) {
  return {
    uuid: UUID,
    version: 3n,
    name: "restorable",
    schedule_spec: "@every 1h",
    event_subject: "customer.updated",
    target_subject: "emailsender.send",
    run_as: "system",
    system_key: null,
    deleted_at: null,
    suspended_at: new Date(),
    suspended_reason: "transient:DISPATCH_TIMEOUT",
    ...over,
  };
}

function seedTriggers(rows: unknown[]) {
  h.findAll.mockImplementation(async (entity?: unknown) => {
    if (entity === JobTriggerEntity || (entity as { name?: string })?.name === "JobTriggerEntity" || (entity as { name?: string })?.name === "job_triggers") return rows;
    return [];
  });
}

beforeEach(() => h.reset());

describe("suspension-restore — service re-registration (transient/job_fault/platform_crypto)", () => {
  it("a transient-suspended trigger auto-restores when its TARGET service re-registers — columns cleared, reload published", async () => {
    seedTriggers([suspendedTrigger()]);
    await svc.restoreOnServiceRegistration("emailsender");
    const patch = h.update.mock.calls.find((c) => (c[1] as Record<string, unknown>)?.suspended_at === null);
    expect(patch, "the suspension columns clear (NULL write)").toBeTruthy();
    expect((patch![1] as Record<string, unknown>).suspended_reason).toBe(null);
    expect(h.publishTriggerChanged, "the live engine reloads the restored trigger").toHaveBeenCalled();
  });

  it("job_fault and platform_crypto reasons auto-restore too — the ratified A cells", async () => {
    for (const reason of ["job_fault:HANDLER_ERROR", "platform_crypto:MESSAGE_KEY_GENERATION_UNKNOWN"]) {
      h.reset();
      seedTriggers([suspendedTrigger({ suspended_reason: reason })]);
      await svc.restoreOnServiceRegistration("emailsender");
      const patch = h.update.mock.calls.find((c) => (c[1] as Record<string, unknown>)?.suspended_at === null);
      expect(patch, `${reason} restores on re-registration`).toBeTruthy();
    }
  });

  it("identity_config NEVER auto-restores — editing is the only cure (D11-A)", async () => {
    seedTriggers([suspendedTrigger({ suspended_reason: "identity_config:AUTH_USER_CONTEXT_MISSING" })]);
    await svc.restoreOnServiceRegistration("emailsender");
    expect(h.update.mock.calls.filter((c) => (c[1] as Record<string, unknown>)?.suspended_at === null)).toHaveLength(0);
  });

  it("a DIFFERENT service re-registering never restores — the target prefix owns the wiring", async () => {
    seedTriggers([suspendedTrigger()]); // target emailsender.send
    await svc.restoreOnServiceRegistration("crm");
    expect(h.update.mock.calls.filter((c) => (c[1] as Record<string, unknown>)?.suspended_at === null)).toHaveLength(0);
  });

  it("a non-suspended trigger is never touched", async () => {
    seedTriggers([suspendedTrigger({ suspended_at: null, suspended_reason: null })]);
    await svc.restoreOnServiceRegistration("emailsender");
    expect(h.update).not.toHaveBeenCalled();
  });
});

describe("suspension-restore — materialize contract-change (module-owned)", () => {
  it("a module-owned suspended trigger restores when materialize writes drifted code-owned fields", async () => {
    // The svc pipeline re-reads the row (optimistic lock + write hooks) —
    // the mock store must carry it, exactly like the live DB would.
    seedTriggers([suspendedTrigger({ system_key: "mod.job", suspended_reason: "job_fault:VALIDATION_ERROR" })]);
    const restored = await svc.maybeRestoreOnContractChange({
      uuid: UUID,
      version: 3n,
      system_key: "mod.job",
      suspended_at: new Date(),
      suspended_reason: "job_fault:VALIDATION_ERROR",
    } as never, true);
    expect(restored).toBe(true);
    const patch = h.update.mock.calls.find((c) => (c[1] as Record<string, unknown>)?.suspended_at === null);
    expect(patch, "the contract-change write clears the suspension").toBeTruthy();
  });

  it("never restores when nothing drifted — unchanged rows are not a fix signal", async () => {
    const restored = await svc.maybeRestoreOnContractChange({
      uuid: UUID,
      system_key: "mod.job",
      suspended_at: new Date(),
      suspended_reason: "job_fault:VALIDATION_ERROR",
    } as never, false);
    expect(restored).toBe(false);
    expect(h.update).not.toHaveBeenCalled();
  });

  it("never restores a user-owned trigger (system_key null) — users have no declaring module", async () => {
    const restored = await svc.maybeRestoreOnContractChange({
      uuid: UUID,
      system_key: null,
      suspended_at: new Date(),
      suspended_reason: "job_fault:HANDLER_ERROR",
    } as never, true);
    expect(restored).toBe(false);
  });
});

describe("suspension-restore — the user surfaces", () => {
  it("manual restore clears the columns for transient/job_fault/platform_crypto — never for identity_config", () => {
    expect(svc.manualRestoreAllowed("transient:DISPATCH_TIMEOUT")).toBe(true);
    expect(svc.manualRestoreAllowed("job_fault:DENIED")).toBe(true);
    expect(svc.manualRestoreAllowed("platform_crypto:MESSAGE_PLAINTEXT_REJECTED")).toBe(true);
    expect(svc.manualRestoreAllowed("identity_config:AUTH_ACTOR_UNRESOLVABLE")).toBe(false);
  });

  it("editing the trigger configuration clears an identity_config suspension — the edit IS the cure", () => {
    // The reason-aware edit predicate: identity_config verdicts are
    // configuration-bound, so a configuration write invalidates them.
    expect(svc.editRestores("identity_config:AUTH_USER_CONTEXT_MISSING")).toBe(true);
    expect(svc.editRestores("identity_config:AUTH_ACTOR_UNRESOLVABLE")).toBe(true);
    // Other classes do NOT restore on edit per the ratified matrix — their
    // paths are re-registration / contract-change / manual resume.
    expect(svc.editRestores("job_fault:HANDLER_ERROR")).toBe(false);
    expect(svc.editRestores("transient:DISPATCH_TIMEOUT")).toBe(false);
    expect(svc.editRestores("platform_crypto:MESSAGE_KEY_GENERATION_UNKNOWN")).toBe(false);
  });

  it("end-user path: a USER edit of the trigger configuration clears an identity_config suspension in the same write — through the real entity hook", async () => {
    const { JobTriggersService } = await import("../modules/jobs/jobs.service.js");
    seedTriggers([suspendedTrigger({
      suspended_reason: "identity_config:AUTH_USER_CONTEXT_MISSING",
      target_subject: "crm.emit_fake_event",
    })]);
    const triggers = new JobTriggersService();
    await triggers.patchRow(UUID, 3n, { target_subject: "emailsender.send" }, "user:micha@primebrick.local");
    const write = h.update.mock.calls.find((c) => (c[1] as Record<string, unknown>)?.suspended_at === null);
    expect(write, "the edit write carries the suspension clear — same atomic write").toBeTruthy();
    expect((write![1] as Record<string, unknown>).suspended_reason).toBe(null);
  });

  it("end-user path: a user edit does NOT clear a job_fault suspension — the ratified paths own it", async () => {
    const { JobTriggersService } = await import("../modules/jobs/jobs.service.js");
    seedTriggers([suspendedTrigger({
      suspended_reason: "job_fault:HANDLER_ERROR",
      target_subject: "crm.emit_fake_event",
    })]);
    const triggers = new JobTriggersService();
    await triggers.patchRow(UUID, 3n, { target_subject: "emailsender.send" }, "user:micha@primebrick.local");
    const cleared = h.update.mock.calls.filter((c) => (c[1] as Record<string, unknown>)?.suspended_at === null);
    expect(cleared, "job_fault verdicts survive the edit — re-registration/contract-change/manual own the restore").toHaveLength(0);
  });
});

// ─── resumeTriggerManual — the trigger-level user resume surface ───────
// Ratified 2026-12-08: the suspension state lives ON THE TRIGGER, so the
// manual resume surface lives on the trigger too — for ALL shapes. This
// closes the event-only gap (no schedule mirror → no schedule action can
// ever reach them). No limbo: auto-resume + user-resume always both exist.
describe("suspension-restore — resumeTriggerManual (the trigger-level user surface)", () => {
  it("event-only suspended trigger resumes — columns cleared, engine reloads (THE gap closure)", async () => {
    const { JobTriggersService } = await import("../modules/jobs/jobs.service.js");
    void JobTriggersService;
    seedTriggers([suspendedTrigger({ schedule_spec: null })]);
    const ok = await svc.resumeTriggerManual(UUID, "user:micha@primebrick.local");
    expect(ok).toBe(true);
    const write = h.update.mock.calls.find((c) => (c[1] as Record<string, unknown>)?.suspended_at === null);
    expect(write, "the suspension columns clear").toBeTruthy();
    expect(h.refreshTrigger, "the engine re-derives — the trigger is live again").toHaveBeenCalledWith(UUID);
  });

  it("schedule-bearing suspended trigger resumes — mirror unsuppressed AND re-armed", async () => {
    seedTriggers([suspendedTrigger()]);
    const ok = await svc.resumeTriggerManual(UUID, "user:micha@primebrick.local");
    expect(ok).toBe(true);
    expect(h.refreshTrigger).toHaveBeenCalledWith(UUID);
  });

  it("identity_config is REJECTED with guidance — the edit is the only cure (D11-A)", async () => {
    seedTriggers([suspendedTrigger({ suspended_reason: "identity_config:AUTH_USER_CONTEXT_MISSING" })]);
    await expect(svc.resumeTriggerManual(UUID, "user:micha@primebrick.local")).rejects.toThrow(/edit/i);
    expect(h.update.mock.calls.filter((c) => (c[1] as Record<string, unknown>)?.suspended_at === null)).toHaveLength(0);
  });

  it("a non-suspended trigger is an honest error — the action never pretends", async () => {
    seedTriggers([suspendedTrigger({ suspended_at: null, suspended_reason: null })]);
    await expect(svc.resumeTriggerManual(UUID, "user:micha@primebrick.local")).rejects.toThrow(/not suspended/i);
  });

  it("a soft-deleted trigger is rejected — user intent outranks; restore the trigger first", async () => {
    seedTriggers([suspendedTrigger({ deleted_at: new Date() })]);
    await expect(svc.resumeTriggerManual(UUID, "user:micha@primebrick.local")).rejects.toThrow(/deleted/i);
  });
});
