/**
 * TOC-7 — enumeration without consumer creation + fossil sweep + reconcile log truth.
 *
 * End-user contract (plan receipts 2026-12-09, user direction ratified):
 *
 * 1. Enumerating live schedule subjects must create ZERO JetStream consumers —
 *    the stream-info subjects_filter API carries the answer. The durable
 *    `sched-enum-${Date.now()}` pull-consumer was a workaround whose price was
 *    a permanent fossil per interrupted enumeration (288 leaked in dev today,
 *    5-25/day, immortal because durable). After the fix the leak is impossible
 *    by construction: the object that could leak no longer exists.
 *
 * 2. Fossil sweep: post-fix no legitimate consumer can ever again be named
 *    `sched-enum-*` or `audit-*` — those names are proof-of-abandonment by
 *    construction. The sweep deletes them on sight once older than the guard
 *    (the timestamp is embedded in the name); young ones survive the
 *    mixed-version transition window; consumers outside the dead namespaces
 *    are never touched.
 *
 * 3. The reconcile summary log line must report the dead_owner bucket — the
 *    field exists in the report and is populated; the one line operators
 *    read must not hide it.
 *
 * 4. Repeatability: N enumerations in a row leave the consumer count
 *    unchanged — the honest empirical shape of "impossible by construction".
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const consumersAdd = vi.fn(async () => ({}));
  const consumersDelete = vi.fn(async () => true);
  const consumersList = vi.fn(async function* (): AsyncGenerator<{ name: string }> {});
  const streamsInfo = vi.fn(async () => ({ state: { subjects: {} as Record<string, number> } }));
  return {
    consumersAdd,
    consumersDelete,
    consumersList,
    streamsInfo,
    logDone: vi.fn(),
    logWarn: vi.fn(),
    reset() {
      this.consumersAdd.mockReset();
      this.consumersDelete.mockReset().mockResolvedValue(true);
      this.consumersList.mockReset();
      this.streamsInfo.mockReset().mockResolvedValue({ state: { subjects: {} } });
      this.logDone.mockReset();
      this.logWarn.mockReset();
    },
  };
});

vi.mock("@primebrick/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@primebrick/sdk")>()),
  NatsClient: {
    getJetStreamManager: async () => ({
      streams: { info: h.streamsInfo },
      consumers: {
        add: h.consumersAdd,
        delete: h.consumersDelete,
        list: h.consumersList,
      },
    }),
    getJetStream: () => {
      throw new Error("getJetStream must never be needed by enumeration — the stream-info API is read-only");
    },
  },
  logger: {
    done: h.logDone,
    warn: h.logWarn,
    info: () => {},
    error: () => {},
    debug: () => {},
  },
}));

import { listJobScheduleSubjects, purgeEnumerationFossils } from "../nats/schedule-mechanism.js";

beforeEach(() => h.reset());

describe("1+4 — enumeration creates zero consumers, repeatably", () => {
  it("returns the live schedule subjects from the stream-info index without touching the consumer API", async () => {
    h.streamsInfo.mockResolvedValue({
      state: {
        subjects: {
          "jobs.schedule.chancellor.aaa": 1,
          "jobs.schedule.chancellor.bbb": 1,
        },
      },
    });

    const subjects = await listJobScheduleSubjects();

    expect(subjects).toEqual(["jobs.schedule.chancellor.aaa", "jobs.schedule.chancellor.bbb"]);
    expect(h.consumersAdd).not.toHaveBeenCalled();
    expect(h.streamsInfo).toHaveBeenCalledTimes(1);
  });

  it("three enumerations in a row create zero consumers — impossible by construction, not best-effort", async () => {
    h.streamsInfo.mockResolvedValue({ state: { subjects: { "jobs.schedule.chancellor.x": 1 } } });

    await listJobScheduleSubjects();
    await listJobScheduleSubjects();
    await listJobScheduleSubjects();

    expect(h.consumersAdd).not.toHaveBeenCalled();
  });

  it("an empty stream yields an empty list — no consumer, no throw", async () => {
    const subjects = await listJobScheduleSubjects();
    expect(subjects).toEqual([]);
    expect(h.consumersAdd).not.toHaveBeenCalled();
  });
});

describe("2 — fossil sweep: dead namespaces are proof-of-abandonment", () => {
  function fossilList(names: string[]) {
    return async function* () {
      for (const name of names) yield { name };
    };
  }

  it("deletes sched-enum/audit consumers older than the guard, spares young ones, never touches other consumers", async () => {
    const now = 1_800_000_000_000;
    const old = now - 20 * 60 * 1000;
    const young = now - 60 * 1000;
    h.consumersList.mockImplementation(
      fossilList([
        `sched-enum-${old}`,
        `audit-${old}`,
        `sched-enum-${young}`, // transition window — in flight on old code
        "svc-legit-durable", // legitimate consumer — never touched
        "chancellor-fire", // legitimate consumer — never touched
      ]) as never,
    );

    const deleted = await purgeEnumerationFossils("JOBS", now);

    expect(deleted.sort()).toEqual([`audit-${old}`, `sched-enum-${old}`].sort());
    expect(h.consumersDelete).toHaveBeenCalledTimes(2);
    expect(h.consumersDelete).not.toHaveBeenCalledWith("JOBS", `sched-enum-${young}`);
    expect(h.consumersDelete).not.toHaveBeenCalledWith("JOBS", "svc-legit-durable");
  });

  it("a fossil exactly at the guard boundary survives — conservative by design", async () => {
    const now = 1_800_000_000_000;
    const barelyYoung = now - 14 * 60 * 1000;
    h.consumersList.mockImplementation(fossilList([`sched-enum-${barelyYoung}`]) as never);

    const deleted = await purgeEnumerationFossils("JOBS", now);

    expect(deleted).toEqual([]);
    expect(h.consumersDelete).not.toHaveBeenCalled();
  });

  it("a delete failure does not abort the sweep — the other fossils still go", async () => {
    const now = 1_800_000_000_000;
    const old = now - 60 * 60 * 1000;
    h.consumersList.mockImplementation(fossilList([`sched-enum-${old}`, `audit-${old + 1}`]) as never);
    h.consumersDelete.mockRejectedValueOnce(new Error("nats transient"));

    const deleted = await purgeEnumerationFossils("JOBS", now);

    expect(deleted).toEqual([`audit-${old + 1}`]);
  });

  it("zero fossils is a no-op — converged state stays quiet", async () => {
    h.consumersList.mockImplementation(fossilList(["svc-legit"]) as never);
    const deleted = await purgeEnumerationFossils("JOBS", Date.now());
    expect(deleted).toEqual([]);
  });

  it("REGRESSION (prova del 9 2026-12-09): deletion never happens while the consumer list is still iterating — server pagination by offset would skip entries shifted mid-walk (250 deleted, 47 skipped on the live 303-consumer stream before the two-phase fix)", async () => {
    const now = 1_800_000_000_000;
    const old = now - 60 * 60 * 1000;
    let iterationExhausted = false;
    h.consumersList.mockImplementation((async function* () {
      for (let i = 0; i < 50; i++) yield { name: `sched-enum-${old + i}` };
      iterationExhausted = true;
    }) as never);
    const deleteOrder: boolean[] = [];
    h.consumersDelete.mockImplementation(async () => {
      deleteOrder.push(iterationExhausted);
      return true;
    });

    const deleted = await purgeEnumerationFossils("JOBS", now);

    expect(deleted).toHaveLength(50);
    expect(deleteOrder).toHaveLength(50);
    expect(deleteOrder.every((afterExhaustion) => afterExhaustion === true)).toBe(true);
  });
});
