import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Enrollment gate for `endpoints.fieldsecurity` — the secured-column census
 * feeds the governed RBAC permission catalog, so a malformed declaration must
 * be refused BEFORE it reaches service_registry. Same captured-handler pattern
 * as the entities gate: the test exercises the real registration callback.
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

function registerPayload(fieldsecurity: unknown) {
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
    endpoints: fieldsecurity === "__absent__" ? {} : { fieldsecurity },
  };
}

const validCensus = {
  entities: [{ entity: "customer", secured_columns: ["email", "tax_code"] }],
};

describe("service.register — endpoints.fieldsecurity enrollment gate", () => {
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
      { entities: [{ entity: "customer", secured_columns: [] }] },
      { entities: [{ entity: "customer", secured_columns: ["email", "email"] }] },
    ];
    for (const bad of badDecls) {
      const res = (await captured.handler!({ request: registerPayload(bad) })) as { registered: boolean; error?: string };
      expect(res.registered, extJsonStringify(bad)).toBe(false);
      expect(res.error).toMatch(/endpoints\.fieldsecurity/);
    }
    expect(mockRepo.insert).not.toHaveBeenCalled();
  });

  it("well-formed census passes the gate and reaches persistence verbatim", async () => {
    const res = (await captured.handler!({ request: registerPayload(validCensus) })) as { registered: boolean; error?: string };
    expect(res.error).toBeUndefined();
    expect(res.registered).toBe(true);
    expect(mockRepo.insert).toHaveBeenCalledTimes(1);
    const row = mockRepo.insert.mock.calls[0][0] as { endpoints: { fieldsecurity: unknown } };
    expect(row.endpoints.fieldsecurity).toEqual(validCensus);
  });

  it("absent fieldsecurity axis — optional for services without secured columns", async () => {
    const res = (await captured.handler!({ request: registerPayload("__absent__") })) as { registered: boolean };
    expect(res.registered).toBe(true);
  });
});
