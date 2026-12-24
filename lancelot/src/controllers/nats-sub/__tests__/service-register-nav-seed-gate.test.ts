import { describe, it, expect, vi, beforeEach } from "vitest";
import { SUPPORTED_LANGUAGES, keyNamespaceOf } from "@primebrick/sdk";

/**
 * Enrollment gate for redundant `.nav` translation seeds.
 *
 * Entity nav labels are composed by construction:
 *   dict → the entity plural
 *   list → `{app.nav.list_prefix} {entity plural}`
 * A seed row whose value equals that composition is illegal redundancy: it
 * must be deleted, and enrollment must refuse the service BEFORE the row is
 * persisted into service_registry. A genuinely different value is authored
 * override and remains legal.
 *
 * The handler is captured from makeNatsRequestRoute — the same callback NATS
 * invokes — so the test exercises the real enrollment sequence, not a private
 * re-implementation.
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

const mockTranslations = { findTranslationValuesForEnrollment: vi.fn() };

vi.mock("../../../modules/system/translations.service.js", () => ({
  TranslationsService: vi.fn().mockImplementation(function () { return mockTranslations; }),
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

type DictRows = Record<string, Record<string, string>>;

function navDeclaration(kind: "list" | "dict", labelKey: string) {
  return {
    route_prefixes: ["/crm"],
    access: "access.crm",
    nav: [{ id: "customers", label_key: labelKey, href: "/crm/customers", default: true }],
    routes: [{ route: "/crm/customers", kind, entity: "customer", label_key: labelKey }],
  };
}

function registerPayload(kind: "list" | "dict", labelKey = "crm.customers.nav") {
  return {
    code: "crm",
    base_url: "http://localhost:8000",
    part_of: "crm",
    is_behind_scaler: true,
    http_healthy: true,
    nats_connected: true,
    service_version: "1.0.0",
    name: "CRM",
    schemas: ["crm"],
    endpoints: { nav: navDeclaration(kind, labelKey) },
  };
}

function setupDicts(rows: DictRows) {
  mockTranslations.findTranslationValuesForEnrollment.mockImplementation((scope: string, keys: string[], languages: string[]) => {
    const out: { key: string; language: string; value: string }[] = [];
    for (const [key, byLanguage] of Object.entries(rows)) {
      if (keyNamespaceOf(key) !== scope || !keys.includes(key)) continue;
      for (const language of languages) {
        const value = byLanguage[language];
        if (value !== undefined) out.push({ key, language, value });
      }
    }
    return Promise.resolve(out);
  });
}

function pluralRows(plural: string) {
  return Object.fromEntries(SUPPORTED_LANGUAGES.map((language) => [language, plural]));
}

describe("service.register — redundant .nav seed enrollment gate", () => {
  beforeEach(async () => {
    for (const fn of Object.values(mockRepo)) fn.mockReset();
    mockTranslations.findTranslationValuesForEnrollment.mockReset();
    mockRepo.findByCode.mockResolvedValue(null);
    mockRepo.findDeletedByCode.mockResolvedValue(null);
    mockRepo.findAllByCode.mockResolvedValue([]);
    mockRepo.findAll.mockResolvedValue([]);
    mockRepo.insert.mockResolvedValue(undefined);
    await new ServiceLifecycleSubscriber().start();
    expect(captured.handler).toBeTypeOf("function");
  });

  it("rejects a list seed equal to the composed list default before persistence", async () => {
    setupDicts({
      "crm.entities.customer.plural": pluralRows("Clienti"),
      "app.nav.list_prefix": pluralRows("Elenco"),
      // Only Italian carries the illegal redundant seed — equality in ANY
      // language is enough to prove migration/manual SQL introduced drift.
      "crm.customers.nav": { "it-IT": "Elenco Clienti" },
    });

    const res = (await captured.handler!({ request: registerPayload("list") })) as { registered: boolean; error?: string };

    expect(res.registered).toBe(false);
    expect(res.error).toMatch(/redundant|duplicate|composed/i);
    expect(res.error).toContain("crm.customers.nav");
    expect(mockRepo.insert).not.toHaveBeenCalled();
  });

  it("rejects a dict seed equal to the bare entity plural before persistence", async () => {
    setupDicts({
      "crm.entities.customer.plural": pluralRows("Clienti"),
      "app.nav.list_prefix": pluralRows("Elenco"),
      "crm.customers.nav": { "it-IT": "Clienti" },
    });

    const res = (await captured.handler!({ request: registerPayload("dict") })) as { registered: boolean; error?: string };

    expect(res.registered).toBe(false);
    expect(res.error).toMatch(/redundant|duplicate|composed/i);
    expect(res.error).toContain("crm.customers.nav");
    expect(mockRepo.insert).not.toHaveBeenCalled();
  });

  it("accepts a genuinely different authored nav override", async () => {
    setupDicts({
      "crm.entities.customer.plural": pluralRows("Clienti"),
      "app.nav.list_prefix": pluralRows("Elenco"),
      "crm.customers.nav": pluralRows("Anagrafiche clienti"),
    });

    const res = (await captured.handler!({ request: registerPayload("list") })) as { registered: boolean; error?: string };

    expect(res.error).toBeUndefined();
    expect(res.registered).toBe(true);
    expect(mockRepo.insert).toHaveBeenCalledTimes(1);
  });

  it("missing plural/prefix rows are not equality evidence and do not block enrollment", async () => {
    setupDicts({
      "crm.customers.nav": pluralRows("Anagrafiche clienti"),
    });

    const res = (await captured.handler!({ request: registerPayload("list") })) as { registered: boolean; error?: string };

    expect(res.error).toBeUndefined();
    expect(res.registered).toBe(true);
    expect(mockRepo.insert).toHaveBeenCalledTimes(1);
  });
});
