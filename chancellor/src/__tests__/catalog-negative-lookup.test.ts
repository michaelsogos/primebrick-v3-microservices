/**
 * TOC-8 — negative-lookup census re-fetch (user direction 2026-12-08:
 * "a, ma non double o loop retry" — exactly ONE re-fetch per lookup,
 * never a second, never a loop).
 *
 * The end-user defect being encoded (proven live in the campaign ledger):
 * when chancellor boots in parallel with another service, the cold census
 * fetch AND the registration broadcast can both miss that service inside a
 * ±100ms window. The catalog then lacks a LIVE service for minutes — every
 * job_trigger write naming its callables is falsely rejected with
 * "not a declared callable" even though the service is online and
 * heartbeating. The catalog has no reconcile and the lazy backstop only
 * fires when the catalog is TOTALLY empty, so the hole never heals until
 * an unrelated re-registration happens by accident.
 *
 * The contract: at exactly the decision point (the lookup that is about
 * to answer "unknown"), the census is re-read ONCE. A service live in the
 * registry heals immediately; a genuinely unknown subject is still rejected
 * — after exactly one re-fetch, never two, never a loop.
 */
import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";

interface CensusState {
  callables: unknown[];
  events: unknown[];
}

/** Mutable census the fake registry serves — tests grow it to simulate a
 *  service whose registration landed AFTER chancellor's boot fetch. */
const census: CensusState = { callables: [], events: [] };
let callableFetchCount = 0;
let eventFetchCount = 0;
const subscribeHandlers = new Map<string, (p: never) => Promise<void>>();

vi.mock("@primebrick/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@primebrick/sdk")>()),
  callNats: vi.fn(async (_subject: string, payload?: { census?: string }) => {
    if (payload?.census === "callables") {
      callableFetchCount += 1;
      return census.callables;
    }
    if (payload?.census === "events") {
      eventFetchCount += 1;
      return census.events;
    }
    return [];
  }),
  NatsClient: {
    subscribe: vi.fn(async (subject: string, handler: (p: never) => Promise<void>) => {
      subscribeHandlers.set(subject, handler);
    }),
  },
  logger: { done: () => {}, warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
}));

const JOB_ROW = {
  service_code: "chancellor",
  callables: [
    { subject: "chancellor.sequence_revive", payload_schema: undefined, permissions: [] },
  ],
};
const EMAIL_ROW = {
  service_code: "emailsender",
  callables: [
    { subject: "emailsender.send", payload_schema: { type: "object" }, permissions: ["EMAIL_SEND_SINGLE"] },
  ],
};
const JOB_EVENT_ROW = { service_code: "chancellor", emits: [{ subject: "chancellor.run_finished" }] };
const CRM_EVENT_ROW = { service_code: "crm", emits: [{ subject: "crm.customer_created" }] };

async function freshCatalog() {
  vi.resetModules();
  return await import("../services/callable-catalog.js");
}

beforeEach(() => {
  census.callables = [];
  census.events = [];
  callableFetchCount = 0;
  eventFetchCount = 0;
  subscribeHandlers.clear();
});

describe("TOC-8 negative-lookup census re-fetch — callable side", () => {
  it("heals a boot-missed registration at the decision point — exactly one re-fetch", async () => {
    census.callables = [JOB_ROW]; // boot census: emailsender mid-restart, missed
    const catalog = await freshCatalog();
    await catalog.startCallableCatalog();
    expect(callableFetchCount).toBe(1); // the boot fetch

    census.callables = [JOB_ROW, EMAIL_ROW]; // emailsender now live in the registry — catalog unaware

    expect(await catalog.callableSubjectKnown("emailsender.send")).toBe(true);
    expect(callableFetchCount).toBe(2); // exactly ONE re-fetch healed it
  });

  it("a genuinely unknown subject is still rejected — exactly one re-fetch, no double, no loop", async () => {
    census.callables = [JOB_ROW];
    const catalog = await freshCatalog();
    await catalog.startCallableCatalog();
    expect(callableFetchCount).toBe(1);

    expect(await catalog.callableSubjectKnown("bogus.nothing")).toBe(false);
    expect(callableFetchCount).toBe(2); // one re-fetch — never a second within the same lookup
  });

  it("a warm positive lookup costs zero census fetches", async () => {
    census.callables = [JOB_ROW, EMAIL_ROW];
    const catalog = await freshCatalog();
    await catalog.startCallableCatalog();
    expect(callableFetchCount).toBe(1);

    expect(await catalog.callableSubjectKnown("emailsender.send")).toBe(true);
    expect(callableFetchCount).toBe(1); // no re-fetch — the catalog already knew
  });

  it("cold-start lookup of a still-unknown subject does NOT double-fetch — the boot census already answered", async () => {
    census.callables = [JOB_ROW];
    const catalog = await freshCatalog();
    // no startCallableCatalog — the lookup itself triggers the cold population
    expect(await catalog.callableSubjectKnown("bogus.nothing")).toBe(false);
    expect(callableFetchCount).toBe(1); // the cold fetch IS the lookup's one fetch — no second
  });

  it("a registration broadcast keeps the re-fetch silent for indexed subjects", async () => {
    census.callables = [JOB_ROW];
    const catalog = await freshCatalog();
    await catalog.startCallableCatalog();
    const register = subscribeHandlers.get("service.register");
    expect(register).toBeDefined();
    await register!({
      code: "emailsender",
      endpoints: { callables: { callables: EMAIL_ROW.callables } },
    } as never);

    expect(await catalog.callableSubjectKnown("emailsender.send")).toBe(true);
    expect(callableFetchCount).toBe(1); // broadcast indexed — zero re-fetch needed
  });
});

describe("TOC-8 negative-lookup census re-fetch — emit side", () => {
  it("heals a boot-missed emit symmetrically — coverage-aware, exactly one re-fetch", async () => {
    census.events = [JOB_EVENT_ROW];
    const catalog = await freshCatalog();
    await catalog.startCallableCatalog();
    expect(eventFetchCount).toBe(1);

    census.events = [JOB_EVENT_ROW, CRM_EVENT_ROW];

    expect(await catalog.emitSubjectKnown("crm.customer_created")).toBe(true);
    expect(eventFetchCount).toBe(2);
  });

  it("a genuinely unemitted subject stays rejected after exactly one re-fetch", async () => {
    census.events = [JOB_EVENT_ROW];
    const catalog = await freshCatalog();
    await catalog.startCallableCatalog();

    expect(await catalog.emitSubjectKnown("nobody.emits_this")).toBe(false);
    expect(eventFetchCount).toBe(2);
  });
});
