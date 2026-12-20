import { describe, expect, it, vi } from "vitest";

import { fieldsecurityPermissionsFromRegistryRows } from "../fieldsecurity-inventory.js";

const crmRow = {
  code: "crm",
  is_enabled: true,
  endpoints: {
    fieldsecurity: {
      entities: [{ entity: "customer", secured_columns: ["email", "tax_code"] }],
    },
  },
};

describe("fieldsecurity inventory — census-derived permission leaves", () => {
  it("derives read/export leaves from enabled services carrying a valid census", () => {
    expect(fieldsecurityPermissionsFromRegistryRows([crmRow])).toEqual([
      "fieldsecurity.customer.email.read",
      "fieldsecurity.customer.email.export",
      "fieldsecurity.customer.tax_code.read",
      "fieldsecurity.customer.tax_code.export",
    ]);
  });

  it("ignores disabled services and malformed/absent declarations — fail-closed inventory", () => {
    const rows = [
      { ...crmRow, is_enabled: false },
      { code: "broken", is_enabled: true, endpoints: { fieldsecurity: { entities: [{ entity: "customer", secured_columns: [] }] } } },
      { code: "headless", is_enabled: true, endpoints: {} },
    ];
    expect(fieldsecurityPermissionsFromRegistryRows(rows)).toEqual([]);
  });
});

describe("SystemService permission catalog", () => {
  it("aggregates static permissions and census-derived fieldsecurity leaves under the fieldsecurity module", async () => {
    vi.resetModules();
    vi.doMock("../fieldsecurity-inventory.js", () => ({
      collectFieldsecurityPermissionLeafKeys: vi.fn(async () => new Set([
        "fieldsecurity.customer.email.read",
        "fieldsecurity.customer.email.export",
      ])),
    }));
    const { SystemService } = await import("../system.service.js");
    const catalog = await new SystemService().listPermissionsCatalog();
    const module = catalog.modules.find((m) => m.code === "fieldsecurity");
    expect(module).toBeDefined();
    expect(module!.permissions.map((p) => p.code)).toEqual([
      "fieldsecurity.customer.email.export",
      "fieldsecurity.customer.email.read",
    ]);
  });
});
