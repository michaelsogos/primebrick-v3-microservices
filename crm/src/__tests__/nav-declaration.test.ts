import { describe, expect, it } from "vitest";
import { validateNavDeclaration, deriveEntityNav, mergeBuiltinNav, flattenNavLeaves, extJsonStringify } from "@primebrick/sdk";

import { CRM_NAV } from "../nav-declaration.js";
import { crmEntityDecls } from "../controllers/http/entities-route.js";

/** The nav shape the service actually registers — the EXACT pipeline
 *  `createMicroservice` composes at boot: derivation from the SAME entity
 *  declarations that serve the routes, then the builtin contribution merge
 *  (sequences lands here through the dal registry seam — never derivable).
 *  `["crm"]` mirrors OWNED_SCHEMAS; db/dal.js is not importable in a unit
 *  test, but the owned schema list is the stable singleton `crm`. */
const DERIVED = mergeBuiltinNav(
  deriveEntityNav(crmEntityDecls, CRM_NAV, { module_code: "crm" }),
  ["crm"],
)!;

/**
 * Write-time gate: the service's own nav declaration must pass the SAME
 * validator the BE applies at enrollment — a violation fails `pnpm test`
 * here long before registration rejects it.
 */
describe("CRM_NAV declaration", () => {
  it("carries cosmetic leaf overrides only — routes derive from entity declarations", () => {
    expect(CRM_NAV.routes).toBeUndefined();
    // 2026-12 contract wave: authored nav is the recursive group forest —
    // the cosmetic overrides live INSIDE customer_management, flattened
    // through the core algebra (never a local walk).
    expect(flattenNavLeaves(CRM_NAV.nav).map((l) => l.href)).toEqual(["/crm/customers", "/crm/customers/create"]);
  });

  it("declares the derived module access namespace (part_of === code collapse)", () => {
    expect(CRM_NAV.access).toBe("access.crm");
  });

  it("customers is the module default leaf — GOTO(module) lands there", () => {
    const defaults = flattenNavLeaves(CRM_NAV.nav).filter((l) => l.default === true);
    expect(defaults.map((l) => l.id)).toEqual(["customers"]);
    expect(defaults[0].href).toBe("/crm/customers");
  });

  it("customer create uses the canonical /create suffix", () => {
    const routes = (DERIVED.routes ?? []).map((r) => r.route);
    expect(routes).toContain("/crm/customers/create");
    expect(routes).not.toContain("/crm/customers/new");
  });

  it("the derived nav passes the shared enrollment validator", () => {
    expect(validateNavDeclaration("crm", DERIVED, "crm")).toBeNull();
  });

  it("derivation emits dict leaves under settings/enumerators for @Dict vocabularies", () => {
    // 2026-12 contract wave: the settings sibling is retired — dicts pin
    // under the recursive settings/enumerators group path, and the route
    // census stays flat at root (recursive groups carry no routes).
    const settings = DERIVED.nav.find((n) => n.id === "settings");
    expect(settings).toBeDefined();
    expect(settings!.kind).toBe("group");
    const dicts = (DERIVED.routes ?? []).filter((r) => r.kind === "dict");
    const entities = dicts.map((d) => d.entity);
    expect(entities).toContain("customer_type");
    expect(entities).toContain("customer_link_type");
    const ct = dicts.find((d) => d.entity === "customer_type")!;
    expect(ct.route).toBe("/crm/settings/customer_types");
    expect(extJsonStringify(settings ?? {})).toContain(ct.route);
  });

  it("derivation emits list+create leaves for standard entities — customer included exactly once", () => {
    const accounts = (DERIVED.routes ?? []).filter((r) => r.entity === "customer_account");
    expect(accounts.map((r) => r.kind).sort()).toEqual(["create", "list"]);
    expect(accounts.find((r) => r.kind === "list")!.route).toBe("/crm/customer_accounts");
    expect(accounts.find((r) => r.kind === "create")!.route).toBe("/crm/customer_accounts/create");
    // customer is standard too; authored leaves contribute cosmetics only
    // and must never duplicate the derived surfaces.
    const customerRoutes = (DERIVED.routes ?? []).filter((r) => r.entity === "customer");
    expect(customerRoutes.length).toBe(2);
    expect(flattenNavLeaves(DERIVED.nav).filter((l) => l.id === "customers").length).toBe(1);
  });

  it("@Relation bridges never leaf — customer_link keeps its API but no surface", () => {
    expect((DERIVED.routes ?? []).some((r) => r.entity === "customer_link")).toBe(false);
    expect(flattenNavLeaves(DERIVED.nav).some((l) => l.id === "customer_links")).toBe(false);
  });

  it("read/audit-only entities derive list-only — customer_consent has no create route", () => {
    const consents = (DERIVED.routes ?? []).filter((r) => r.entity === "customer_consent");
    expect(consents.map((r) => r.kind)).toEqual(["list"]);
  });
});

describe("CRM derived recursive virtual groups", () => {
  type NavNode = { id: string; href?: string; children?: NavNode[] };
  const tree = () => DERIVED.nav as unknown as NavNode[];
  const group = (id: string) => tree().find((n) => n.id === id);

  it("declares customer_management as the default operational group", () => {
    expect((CRM_NAV as unknown as Record<string, unknown>).default_operational_group).toBe("customer_management");
  });

  it("places authored operational groups in pinned order with settings last", () => {
    expect(tree().map((n) => n.id)).toEqual([
      "customer_management",
      "contact_management",
      "address_management",
      "settings",
    ]);
  });

  it("keeps customers and unassigned standard entities inside customer_management", () => {
    const hrefs = extJsonStringify(group("customer_management") ?? {});
    expect(hrefs).toContain("/crm/customers");
    expect(hrefs).toContain("/crm/customer_accounts");
    expect(hrefs).toContain("/crm/customer_consents");
  });

  it("places explicitly assigned entities in their authored groups", () => {
    expect(extJsonStringify(group("contact_management") ?? {})).toContain("/crm/customer_contacts");
    expect(extJsonStringify(group("address_management") ?? {})).toContain("/crm/local_addresses");
  });

  it("places dicts under settings/enumerators and sequences directly under settings", () => {
    const settings = group("settings");
    expect(settings?.children?.map((n) => n.id)).toEqual(["enumerators", "sequences"]);
    const enumerators = settings?.children?.find((n) => n.id === "enumerators");
    expect(extJsonStringify(enumerators ?? {})).toContain("/crm/settings/customer_types");
    expect(settings?.children?.find((n) => n.id === "sequences")?.href).toBe("/crm/settings/sequences");
  });
});
