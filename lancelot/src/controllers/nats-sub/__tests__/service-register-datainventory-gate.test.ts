import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * M-DP.3b — enrollment gate for `endpoints.data_inventory` (RED spec,
 * pre-implementation).
 *
 * The integral per-column census is the federation channel of the privacy
 * scan engine: bedivere reads service_registry.endpoints.data_inventory to
 * compose scan-decisions. A malformed declaration must be refused BEFORE it
 * reaches service_registry — same captured-handler pattern as the
 * fieldsecurity gate: the test exercises the real registration callback.
 */

const captured: { handler?: (arg: { request: unknown }) => Promise<unknown> } = {};

vi.mock("@primebrick/sdk", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@primebrick/sdk")>();
  return {
    ...mod,
    makeNatsRequestRoute: vi.fn(async (routes: { handler: (arg: { request: unknown }) => Promise<unknown> }[]) => {
      captured.handler = routes[0].handler;
    }),
    NatsClient: { subscribe: vi.fn(async () => undefined), publish: vi.fn(async () => undefined), publishEphemeralLossy: vi.fn(async () => undefined) },
  };
});

const mockRepo = {
  findByCode: vi.fn(),
  findByCodeAndBaseUrl: vi.fn(),
  findAllByCode: vi.fn(),
  findDeletedByCode: vi.fn(),
  findDeletedByCodeAndBaseUrl: vi.fn(),
  restoreByUuid: vi.fn(),
  insert: vi.fn(),
  updateByCode: vi.fn(),
  updateByCodeAndBaseUrl: vi.fn(),
  findAll: vi.fn(),
};

vi.mock("../../../modules/system/service-registry.service.js", () => ({
  ServiceRegistryService: vi.fn().mockImplementation(function () { return mockRepo; }),
}));

vi.mock("../../../modules/proxy/service-events-bus.js", () => ({
  serviceEventsBus: { emit: vi.fn() },
}));

vi.mock("../../../modules/mcp/tools/openapi-discovery.js", () => ({
  discoverEntitiesFromService: vi.fn(async () => []),
}));

vi.mock("../../../modules/mcp/tools/entity-registry.js", () => ({
  entityRegistry: { registerServiceEntities: vi.fn(), removeService: vi.fn() },
}));

import { ServiceLifecycleSubscriber } from "../service-lifecycle-subscriber.js";
import { extJsonStringify } from "@primebrick/sdk";

function registerPayload(dataInventory: unknown) {
  return {
    code: "crm",
    base_url: "http://localhost:3007",
    part_of: "crm",
    is_behind_scaler: true,
    http_healthy: true,
    nats_connected: true,
    service_version: "1.0.0",
    name: "CRM",
    schemas: ["crm"],
    endpoints: dataInventory === "__absent__" ? {} : { data_inventory: dataInventory },
  };
}

const validCensus = {
  entities: [
    {
      entity: "customer",
      columns: [
        { name: "uuid", pg_type: "uuid" },
        { name: "email", pg_type: "text", secured: true, personal_data: true },
        { name: "ip_address", pg_type: "inet" },
        { name: "notes", pg_type: "text", privacy_opt_out: { reason: "internal scratch annotations" } },
      ],
    },
  ],
};

describe("service.register — endpoints.data_inventory enrollment gate", () => {
  beforeEach(async () => {
    for (const fn of Object.values(mockRepo)) fn.mockReset();
    mockRepo.findByCode.mockResolvedValue(null);
    mockRepo.findDeletedByCode.mockResolvedValue(null);
    mockRepo.findAllByCode.mockResolvedValue([]);
    mockRepo.findAll.mockResolvedValue([]);
    mockRepo.insert.mockResolvedValue(undefined);
    await new ServiceLifecycleSubscriber().start();
    expect(captured.handler).toBeTypeOf("function");
  });

  it("malformed census declarations → rejected before persistence", async () => {
    const badDecls = [
      "customer",
      42,
      [],
      { entities: {} },
      { entities: ["customer"] },
      { entities: [{ entity: "Customer-Ops", columns: [] }] },
      { entities: [{ entity: "customer", columns: [{ name: "Email" }] }] },
      { entities: [{ entity: "customer", columns: [{ name: "email" }, { name: "email" }] }] },
      { entities: [{ entity: "customer", columns: [{ name: "email", secured: "yes" }] }] },
      { entities: [{ entity: "customer", columns: [{ name: "notes", privacy_opt_out: { reason: "" } }] }] },
      { entities: [{ entity: "customer" }] },
      { entities: [{ entity: "customer", columns: [{ name: "email", unknown_fact: true }] }] },
    ];
    for (const bad of badDecls) {
      const res = (await captured.handler!({ request: registerPayload(bad) })) as { registered: boolean; error?: string };
      expect(res.registered, extJsonStringify(bad)).toBe(false);
      expect(res.error).toMatch(/endpoints\.data_inventory/);
    }
    expect(mockRepo.insert).not.toHaveBeenCalled();
  });

  it("well-formed census passes the gate and reaches persistence verbatim", async () => {
    const res = (await captured.handler!({ request: registerPayload(validCensus) })) as { registered: boolean; error?: string };
    expect(res.error).toBeUndefined();
    expect(res.registered).toBe(true);
    expect(mockRepo.insert).toHaveBeenCalledTimes(1);
    const row = mockRepo.insert.mock.calls[0][0] as { endpoints: { data_inventory: unknown } };
    expect(row.endpoints.data_inventory).toEqual(validCensus);
  });

  it("absent data_inventory axis — optional for services that predate the census", async () => {
    const res = (await captured.handler!({ request: registerPayload("__absent__") })) as { registered: boolean };
    expect(res.registered).toBe(true);
  });
});
