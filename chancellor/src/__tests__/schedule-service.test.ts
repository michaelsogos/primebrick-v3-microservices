/**
 * schedule-service — the atomic arm/disarm protocol, sole writer of
 * `jobs.schedule.*` declarations and their `job_schedules` mirror.
 *
 * Under test:
 *   arm    → ensure(PubAck) → read-back verify → mirror upsert;
 *            mirror failure COMPENSATES with a purge
 *   disarm → cancel(PubAck) → read-back absent verify → mirror flip;
 *            a surviving declaration NEVER flips the row
 *   drift  → stale (terminal row + live decl) / missing (armed + no decl)
 *            / expected absence (past @at, expired TTL) is NOT drift
 *   fired  → only `once`+`armed` rows flip to fired
 */
import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dalPgMock } from "./mock-dal.js";

const h = vi.hoisted(() => ({
  ensure: vi.fn(async (_opts?: unknown) => BigInt(7)),
  cancel: vi.fn(async (_subject?: unknown, _cancel?: unknown) => BigInt(8)),
  get: vi.fn(async (_subject?: unknown) => null as unknown),
  list: vi.fn(async () => [] as string[]),
  purge: vi.fn(async () => [] as string[]),
  logDone: vi.fn(),
  findAll: vi.fn(async () => [] as unknown[]),
  add: vi.fn(async (_entity?: unknown, _row?: unknown) => ({ uuid: "sched-row-1" })),
  update: vi.fn(async () => ({})),
  hardDelete: vi.fn(async () => ({})),
  reset() {
    // mockReset (not mockClear) — a sticky rejected impl must not leak
    // into the next test.
    this.ensure.mockReset();
    this.ensure.mockResolvedValue(BigInt(7));
    this.cancel.mockReset();
    this.cancel.mockResolvedValue(BigInt(8));
    this.get.mockReset();
    this.get.mockResolvedValue(null);
    this.list.mockReset();
    this.list.mockResolvedValue([]);
    this.purge.mockReset();
    this.purge.mockResolvedValue([]);
    this.logDone.mockReset();
    this.findAll.mockReset();
    this.findAll.mockResolvedValue([]);
    this.add.mockReset();
    this.add.mockResolvedValue({ uuid: "sched-row-1" });
    this.update.mockReset();
    this.update.mockResolvedValue({});
    this.hardDelete.mockReset();
    this.hardDelete.mockResolvedValue({});
  },
}));

vi.mock("../nats/schedule-mechanism.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../nats/schedule-mechanism.js")>()),
  ensureJobSchedule: h.ensure,
  cancelJobSchedule: h.cancel,
  getJobSchedule: h.get,
  listJobScheduleSubjects: h.list,
  purgeEnumerationFossils: h.purge,
}));
vi.mock("@primebrick/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@primebrick/sdk")>()),
  logger: { done: h.logDone, warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock("@primebrick/dal-pg", async (importOriginal) =>
  dalPgMock({ findAll: h.findAll, add: h.add, update: h.update, hardDelete: h.hardDelete }, importOriginal),
);

const svc = await import("../services/schedule-service.js");

const decl = (over: Record<string, unknown> = {}) => ({
  subject: "jobs.schedule.chancellor.trig-1",
  schedule: "@every 6h",
  target: "jobs.due.system.chancellor.forward.trig-1",
  seq: 7,
  ...over,
});

const armInput = (over: Record<string, unknown> = {}) => ({
  schedule_subject: "jobs.schedule.chancellor.trig-1",
  schedule: "@every 6h",
  target: "jobs.due.system.chancellor.forward.trig-1",
  trigger_uuid: "00000000-0000-7000-8000-000000000001",
  ...over,
});

const mirrorRow = (over: Record<string, unknown> = {}) => ({
  uuid: "row-1",
  schedule_subject: "jobs.schedule.chancellor.trig-1",
  trigger_uuid: "00000000-0000-7000-8000-000000000001",
  run_as: "user",
  schedule_spec: "@every 1d",
  schedule_type: "recurring",
  target_subject: "emailsender.send",
  status: "armed",
  version: 3,
  ...over,
});

beforeEach(() => h.reset());

describe("declareSchedule — arm protocol", () => {
  it("ensure → read-back verify → mirror insert, in order", async () => {
    const order: string[] = [];
    h.ensure.mockImplementation(async () => (order.push("ensure"), BigInt(7)));
    h.get.mockImplementation(async () => (order.push("verify"), decl()));
    h.add.mockImplementation(async () => (order.push("mirror"), { uuid: "sched-row-1" }));

    await svc.declareSchedule(armInput());

    expect(order).toEqual(["ensure", "verify", "mirror"]);
    expect(h.add).toHaveBeenCalledOnce();
    const row = h.add.mock.calls[0]![1] as unknown as Record<string, unknown>;
    expect(row).toMatchObject({
      schedule_subject: "jobs.schedule.chancellor.trig-1",
      trigger_uuid: "00000000-0000-7000-8000-000000000001",
      status: "armed",
      schedule_type: "recurring",
    });
    expect(row).not.toHaveProperty("name");
  });

  it("a missing/empty trigger_uuid NEVER declares — every mirror is trigger-owned", async () => {
    await expect(
      svc.declareSchedule(armInput({ trigger_uuid: undefined })),
    ).rejects.toMatchObject({ internal_code: "MISSING_TRIGGER_UUID" });
    await expect(
      svc.declareSchedule(armInput({ trigger_uuid: "" })),
    ).rejects.toMatchObject({ internal_code: "MISSING_TRIGGER_UUID" });
    expect(h.ensure).not.toHaveBeenCalled();
  });

  it("a declaration that stores but loses its schedule headers → ARM_VERIFY_FAILED", async () => {
    h.get.mockResolvedValue(decl({ schedule: undefined })); // stored, not schedulable

    await expect(svc.declareSchedule(armInput())).rejects.toMatchObject({ internal_code: "ARM_VERIFY_FAILED" });
    expect(h.add).not.toHaveBeenCalled();
  });

  it("mirror failure COMPENSATES — the declaration is purged, never left live", async () => {
    h.get.mockResolvedValue(decl());
    h.add.mockRejectedValue(new Error("pg down"));

    await expect(svc.declareSchedule(armInput())).rejects.toMatchObject({ internal_code: "MIRROR_WRITE_FAILED" });
    expect(h.cancel).toHaveBeenCalledWith(
      "jobs.schedule.chancellor.trig-1",
      "jobs.cancel.chancellor.trig-1",
    );
  });

  it("the schedule target MUST be a jobs.due lane — anything else is malformed", async () => {
    await expect(
      svc.declareSchedule(armInput({ target: "emailsender.send" })),
    ).rejects.toMatchObject({ internal_code: "INVALID_TARGET_SUBJECT" });
    expect(h.ensure).not.toHaveBeenCalled();
  });

  it("a sub-minute @every NEVER declares — the arm-path floor backstop", async () => {
    await expect(svc.declareSchedule(armInput({ schedule: "@every 10s" }))).rejects.toMatchObject({
      internal_code: "SCHEDULE_BELOW_MIN_INTERVAL",
    });
    expect(h.ensure).not.toHaveBeenCalled();
    // the floor boundary itself arms
    h.get.mockResolvedValue(decl({ schedule: "@every 60s" }));
    await svc.declareSchedule(armInput({ schedule: "@every 60s" }));
    expect(h.ensure).toHaveBeenCalled();
    // non-@every specs are exempt by construction (one-shot / cron minute floor)
    h.get.mockResolvedValue(decl({ schedule: "@at 2027-06-01T00:00:00Z" }));
    await svc.declareSchedule(armInput({ schedule: "@at 2027-06-01T00:00:00Z" }));
  });

  it("ttl lands on the row as expires_at = armed_at + ttl", async () => {
    h.get.mockResolvedValue(decl());
    await svc.declareSchedule(armInput({ ttl: "1h" }));
    const row = h.add.mock.calls[0]![1] as unknown as Record<string, unknown>;
    expect((row.expires_at as Date).getTime()).toBeGreaterThan(Date.now() + 3_500_000);
  });

  it("a fired once row + same spec → skipped, NOTHING re-declared (a past @at fires immediately)", async () => {
    const spec = "@at 2026-01-01T00:00:00Z";
    h.findAll.mockResolvedValue([
      mirrorRow({ status: "fired", schedule_type: "once", schedule_spec: spec }),
    ]);

    const r = await svc.declareSchedule(armInput({ schedule: spec }));

    expect(r).toEqual({ skipped: "terminal-once" });
    expect(h.ensure).not.toHaveBeenCalled();
    expect(h.add).not.toHaveBeenCalled();
    expect(h.update).not.toHaveBeenCalled();
  });

  it("an expired once row + same spec → skipped", async () => {
    const spec = "@at 2026-01-01T00:00:00Z";
    h.findAll.mockResolvedValue([
      mirrorRow({ status: "expired", schedule_type: "once", schedule_spec: spec }),
    ]);

    const r = await svc.declareSchedule(armInput({ schedule: spec }));
    expect(r).toEqual({ skipped: "terminal-once" });
    expect(h.ensure).not.toHaveBeenCalled();
  });

  it("a fired once row + CHANGED spec → new lifecycle, arms normally", async () => {
    h.findAll.mockResolvedValue([
      mirrorRow({ status: "fired", schedule_type: "once", schedule_spec: "@at 2026-01-01T00:00:00Z" }),
    ]);
    h.get.mockResolvedValue(decl({ schedule: "@every 6h" }));

    const r = await svc.declareSchedule(armInput());

    expect(r.skipped).toBeUndefined();
    expect(h.ensure).toHaveBeenCalledOnce();
    // mirror row resets to armed — a new lifecycle, not a re-fire. The
    // served `fired_at` is a run-derived projection (never written); the
    // next-fire mirror carries the mechanism's own stamp; the actor is
    // the honest `system:chancellor` stamp, not provenance soup.
    expect(h.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: "armed", next_fire_mirror_at: expect.any(Date) }),
      expect.objectContaining({ actor: "system:chancellor" }),
    );
  });
});

describe("disarmSchedule — disarm protocol", () => {
  it("cancel → absent verify → row flips disarmed", async () => {
    const row = mirrorRow({ status: "armed" });
    h.findAll.mockResolvedValue([row]);
    h.get.mockResolvedValue(null); // declaration gone

    await svc.disarmSchedule("jobs.schedule.chancellor.trig-1", "system:test");

    expect(h.cancel).toHaveBeenCalledWith("jobs.schedule.chancellor.trig-1", "jobs.cancel.chancellor.trig-1");
    expect(h.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ uuid: "row-1", status: "disarmed" }),
      expect.anything(),
    );
  });

  it("a declaration surviving its purge PubAck NEVER flips the row", async () => {
    const row = mirrorRow({ status: "armed" });
    h.findAll.mockResolvedValue([row]);
    h.get.mockResolvedValue(decl({ subject: "jobs.schedule.chancellor.trig-1" })); // still live!

    await expect(svc.disarmSchedule("jobs.schedule.chancellor.trig-1", "system:test")).rejects.toMatchObject(
      { internal_code: "DISARM_VERIFY_FAILED" },
    );
    expect(h.update).not.toHaveBeenCalled();
  });
});

describe("markScheduleFired — one-shot lifecycle", () => {
  it("flips only once+armed rows", async () => {
    h.findAll.mockResolvedValue([mirrorRow({ schedule_type: "once", schedule_spec: "@at 2030-01-01T00:00:00Z" })]);
    await svc.markScheduleFired("jobs.schedule.chancellor.trig-1");
    expect(h.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: "fired" }),
      expect.anything(),
    );
  });

  it("a recurring schedule never flips — its declaration lives on", async () => {
    h.findAll.mockResolvedValue([]); // the status/type filter found nothing
    await svc.markScheduleFired("jobs.schedule.chancellor.trig-1");
    expect(h.update).not.toHaveBeenCalled();
  });
});

describe("scheduleDrift — mirror vs live truth", () => {
  const row = mirrorRow();

  it("terminal row + live declaration → stale (NATS still fires!)", () => {
    const d = svc.scheduleDrift({ ...row, status: "disarmed" }, true);
    expect(d).toEqual({ live: true, drift: "stale" });
  });

  it("armed row + missing declaration → missing", () => {
    const d = svc.scheduleDrift({ ...row, status: "armed" }, false);
    expect(d).toEqual({ live: false, drift: "missing" });
  });

  it("armed row + live declaration → no drift", () => {
    const d = svc.scheduleDrift({ ...row, status: "armed" }, true);
    expect(d).toEqual({ live: true, drift: null });
  });

  it("once + past @at + no declaration → expected absence, NOT drift", () => {
    const d = svc.scheduleDrift(
      { ...row, status: "armed", schedule_type: "once", schedule_spec: "@at 2020-01-01T00:00:00Z" },
      false,
    );
    expect(d.drift).toBeNull();
  });

  it("recurring + expired ttl + no declaration → expected absence, NOT drift", () => {
    const d = svc.scheduleDrift(
      { ...row, status: "armed", expires_at: new Date(Date.now() - 1000) },
      false,
    );
    expect(d.drift).toBeNull();
  });

  it("enumeration failure → drift unknown, never guessed", () => {
    const d = svc.scheduleDrift(row, undefined);
    expect(d).toEqual({ live: undefined, drift: null });
  });
});

describe("reconcileSchedules — strict enforcement", () => {
  it("terminal row + live declaration → purged (NATS loses)", async () => {
    h.findAll.mockResolvedValue([mirrorRow({ status: "disarmed" })]);
    h.get.mockResolvedValue(decl({ subject: "jobs.schedule.chancellor.trig-1" }));

    const report = await svc.reconcileSchedules();

    expect(h.cancel).toHaveBeenCalledWith("jobs.schedule.chancellor.trig-1", "jobs.cancel.chancellor.trig-1");
    expect(report.purged_stale).toEqual(["jobs.schedule.chancellor.trig-1"]);
  });

  it("live declaration + no row → orphan, PURGED strict (JH is the only writer)", async () => {
    h.findAll.mockResolvedValue([]);
    h.list.mockResolvedValue(["jobs.schedule.rogue.job"]);

    const report = await svc.reconcileSchedules();

    expect(h.cancel).toHaveBeenCalledWith("jobs.schedule.rogue.job", "jobs.cancel.rogue.job");
    expect(report.purged_orphan).toEqual(["jobs.schedule.rogue.job"]);
  });

  it("armed row + missing declaration → reported, not silently healed", async () => {
    h.findAll.mockResolvedValue([mirrorRow({ status: "armed" })]);
    h.get.mockResolvedValue(null);

    const report = await svc.reconcileSchedules();

    expect(report.armed_missing).toEqual(["jobs.schedule.chancellor.trig-1"]);
  });

  it("armed-missing + rescueTrigger → re-derived via the owning trigger, not surfaced", async () => {
    h.findAll.mockResolvedValue([
      mirrorRow({ status: "armed", trigger_uuid: "00000000-0000-7000-8000-000000000009" }),
    ]);
    h.get.mockResolvedValue(null);
    const rescue = vi.fn(async () => {});

    const report = await svc.reconcileSchedules({ rescueTrigger: rescue });

    expect(rescue).toHaveBeenCalledWith("00000000-0000-7000-8000-000000000009");
    expect(report.trigger_rescued).toEqual(["jobs.schedule.chancellor.trig-1"]);
    expect(report.armed_missing).toEqual([]);
  });

  it("armed-missing without rescueTrigger → surfaced (the owner must re-derive)", async () => {
    h.findAll.mockResolvedValue([mirrorRow({ status: "armed" })]);
    h.get.mockResolvedValue(null);
    const rescue = vi.fn(async () => {});

    const report = await svc.reconcileSchedules();

    expect(rescue).not.toHaveBeenCalled();
    expect(report.armed_missing).toEqual(["jobs.schedule.chancellor.trig-1"]);
  });

  it("once + past @at + missing declaration → self-heals to fired", async () => {
    h.findAll.mockResolvedValue([
      mirrorRow({ status: "armed", schedule_type: "once", schedule_spec: "@at 2020-01-01T00:00:00Z" }),
    ]);
    h.get.mockResolvedValue(null);

    const report = await svc.reconcileSchedules();

    expect(report.self_healed).toEqual([{ subject: "jobs.schedule.chancellor.trig-1", to: "fired" }]);
    expect(h.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: "fired" }),
      expect.anything(),
    );
  });

  it("one subject's lookup failure never aborts the pass", async () => {
    h.findAll.mockResolvedValue([
      mirrorRow({ uuid: "a", schedule_subject: "jobs.schedule.chancellor.a" }),
      mirrorRow({ uuid: "b", schedule_subject: "jobs.schedule.chancellor.b", status: "disarmed" }),
    ]);
    h.get
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce(decl({ subject: "jobs.schedule.chancellor.b" }));

    const report = await svc.reconcileSchedules();

    expect(report.errors).toHaveLength(1);
    expect(report.purged_stale).toEqual(["jobs.schedule.chancellor.b"]);
  });

  it("reconcile-drops-dead-owner-schedule — armed mirror + live declaration + dead owner → purged and dropped, never rescued", async () => {
    h.findAll.mockResolvedValue([mirrorRow({ status: "armed" })]);
    h.get.mockResolvedValue(decl({ subject: "jobs.schedule.chancellor.trig-1" }));
    const deadOwners = vi.fn(async () => new Set(["00000000-0000-7000-8000-000000000001"]));
    const rescue = vi.fn(async () => {});

    const report = await svc.reconcileSchedules({ rescueTrigger: rescue, deadTriggerUuids: deadOwners });

    expect(h.cancel).toHaveBeenCalledWith("jobs.schedule.chancellor.trig-1", "jobs.cancel.chancellor.trig-1");
    expect(h.hardDelete).toHaveBeenCalled();
    expect(report.dead_owner_dropped).toEqual(["jobs.schedule.chancellor.trig-1"]);
    expect(report.trigger_rescued).toEqual([]);
    expect(rescue).not.toHaveBeenCalled();
  });

  it("reconcile-keeps-live-owner-armed — live owner + armed + live declaration is untouched", async () => {
    h.findAll.mockResolvedValue([mirrorRow({ status: "armed" })]);
    h.get.mockResolvedValue(decl({ subject: "jobs.schedule.chancellor.trig-1" }));
    const deadOwners = vi.fn(async () => new Set<string>());

    const report = await svc.reconcileSchedules({ deadTriggerUuids: deadOwners });

    expect(h.cancel).not.toHaveBeenCalled();
    expect(h.hardDelete).not.toHaveBeenCalled();
    expect(report.dead_owner_dropped).toEqual([]);
  });

  it("reconcile-dead-owner-without-declaration — mirror dropped, never re-armed", async () => {
    h.findAll.mockResolvedValue([mirrorRow({ status: "armed" })]);
    h.get.mockResolvedValue(null);
    const deadOwners = vi.fn(async () => new Set(["00000000-0000-7000-8000-000000000001"]));
    const rescue = vi.fn(async () => {});

    const report = await svc.reconcileSchedules({ rescueTrigger: rescue, deadTriggerUuids: deadOwners });

    // No live declaration to purge — but the mirror must drop and the
    // rescue path must NEVER fire for a dead owner (it would re-arm).
    expect(h.hardDelete).toHaveBeenCalled();
    expect(report.dead_owner_dropped).toEqual(["jobs.schedule.chancellor.trig-1"]);
    expect(rescue).not.toHaveBeenCalled();
    expect(report.trigger_rescued).toEqual([]);
    expect(report.armed_missing).toEqual([]);
  });

  it("reconcile-drops-dead-owner-terminal-tombstones — fired/disarmed mirrors + dead owner → dropped: the delete-path doctrine enforced retroactively (row 19)", async () => {
    // Row 19: the live delete path (refreshTrigger) drops the mirror row
    // UNCONDITIONALLY at any status — a row nobody can ever operate must not
    // exist. Tombstones in the DB are fossils of the lossy bulk-delete era;
    // the reconcile must enforce the same doctrine retroactively, at any status.
    h.findAll.mockResolvedValue([
      mirrorRow({ uuid: "t1", schedule_subject: "jobs.schedule.chancellor.trig-fired", status: "fired" }),
      mirrorRow({ uuid: "t2", schedule_subject: "jobs.schedule.chancellor.trig-disarmed", status: "disarmed" }),
    ]);
    h.get.mockResolvedValue(null);
    const deadOwners = vi.fn(async () => new Set(["00000000-0000-7000-8000-000000000001"]));

    const report = await svc.reconcileSchedules({ deadTriggerUuids: deadOwners });

    expect(h.hardDelete).toHaveBeenCalledTimes(2);
    expect(report.dead_owner_dropped).toEqual(["jobs.schedule.chancellor.trig-fired", "jobs.schedule.chancellor.trig-disarmed"]);
  });

  it("reconcile-keeps-live-owner-terminal-history — fired mirror + live owner → untouched: audit history is never garbage-collected", async () => {
    h.findAll.mockResolvedValue([mirrorRow({ status: "fired" })]);
    h.get.mockResolvedValue(null);
    const deadOwners = vi.fn(async () => new Set<string>());

    const report = await svc.reconcileSchedules({ deadTriggerUuids: deadOwners });

    expect(h.hardDelete).not.toHaveBeenCalled();
    expect(report.dead_owner_dropped).toEqual([]);
  });

  it("reconcile-dead-owner-terminal-with-live-declaration — disarmed zombie declaration cancelled before the mirror drops, no orphan fire left behind", async () => {
    h.findAll.mockResolvedValue([mirrorRow({ status: "disarmed" })]);
    h.get.mockResolvedValue(decl({ subject: "jobs.schedule.chancellor.trig-1" }));
    const deadOwners = vi.fn(async () => new Set(["00000000-0000-7000-8000-000000000001"]));

    const report = await svc.reconcileSchedules({ deadTriggerUuids: deadOwners });

    expect(h.cancel).toHaveBeenCalledWith("jobs.schedule.chancellor.trig-1", "jobs.cancel.chancellor.trig-1");
    expect(h.hardDelete).toHaveBeenCalled();
    expect(report.dead_owner_dropped).toEqual(["jobs.schedule.chancellor.trig-1"]);
  });

  it("reconcile-invokes-fossil-sweep — TOC-7 wiring: the periodic reconcile runs purgeEnumerationFossils and reports fossils in the report", async () => {
    h.findAll.mockResolvedValue([]);
    h.purge.mockResolvedValue(["sched-enum-1700000000000"]);

    const report = await svc.reconcileSchedules();

    expect(h.purge).toHaveBeenCalledTimes(1);
    expect(report.fossil_consumers_purged).toEqual(["sched-enum-1700000000000"]);
  });

  it("reconcile-log-line-truth — the one line operators read reports the dead_owner and fossils buckets, never hides them", async () => {
    h.findAll.mockResolvedValue([mirrorRow({ status: "armed" })]);
    h.get.mockResolvedValue(decl({ subject: "jobs.schedule.chancellor.trig-1" }));
    const deadOwners = vi.fn(async () => new Set(["00000000-0000-7000-8000-000000000001"]));
    h.purge.mockResolvedValue(["audit-1700000000000"]);

    await svc.reconcileSchedules({ deadTriggerUuids: deadOwners });

    const line = String((h.logDone.mock.calls[0] ?? [])[0] ?? "");
    expect(line).toContain("1 dead-owner-dropped");
    expect(line).toContain("1 fossils-purged");
    expect(line).toContain("errors");
  });

  it("reconcile-sweep-failure-is-contained — a sweep error lands in report.errors, never aborts the pass", async () => {
    h.findAll.mockResolvedValue([]);
    h.purge.mockRejectedValue(new Error("nats away"));

    const report = await svc.reconcileSchedules();

    expect(report.errors.some((e) => e.error.includes("fossil sweep failed"))).toBe(true);
  });
});
