import { describe, it, expect, vi } from "vitest";

/**
 * ModuleDiscoveryService — the access-axis contract, verified on the
 * derived-leaf semantics the whole shell depends on:
 *
 *  - leaf keys are DERIVED from routes (`access.{ns}.{leaf}`), never
 *    declared — `create`/`[param]` collapse into their owning leaf
 *  - coverage is exact-or-wildcard only: a bare namespace grant
 *    (`access.system.chancellor`) covers NOTHING — `access.system.chancellor.*` covers
 *    the module, `access.system.*` the whole app
 *  - module visibility is derived: ≥1 accessible leaf ⇒ module exists
 *  - no is_admin inheritance — access grants are always explicit
 *  - `home` is dead — `default` rides the nav item as a flag
 *  - undeclared (headless) services pass through unfiltered
 */

// The registry feed — synthetic service rows.
const mockRegistry = { findAll: vi.fn() };

// The translations feed — the labels seed resolves through the same
// service the i18n dict endpoint uses; tests stub it per scope.
const mockTranslations = { getI18nDict: vi.fn() };

vi.mock("../service-registry.service.js", () => ({
  ServiceRegistryService: vi.fn().mockImplementation(function () {
    return mockRegistry;
  }),
}));

vi.mock("../translations.service.js", () => ({
  TranslationsService: vi.fn().mockImplementation(function () {
    return mockTranslations;
  }),
}));

// Lane identity is the gateway's own boot fact — tests control it per
// scenario: `null` is the fleet shape, a slug the lane-born one.
vi.mock("../../lane-identity.js", () => ({ ownLaneSuffix: vi.fn(() => null) }));

import { ownLaneSuffix } from "../../lane-identity.js";
import { ModuleDiscoveryService } from "../module-discovery.service.js";

const laneSuffixMock = vi.mocked(ownLaneSuffix);

function svc(over: Record<string, unknown>) {
  return {
    code: "svc",
    name: "Svc",
    is_enabled: true,
    icon: "box",
    part_of: "system",
    is_reserved: false,
    is_default: false,
    label_key: null,
    endpoints: null,
    // Live-instance vocabulary (c33fa7c): only `online` rows publish —
    // fixtures default to online so the access-axis tests measure what
    // they mean to measure, never the liveness filter.
    status: "online",
    ...over,
  } as never;
}

const settingsRow = svc({ code: "settings", name: "Settings", is_reserved: true, is_default: true, icon: "settings" });

const jobRow = svc({
  code: "chancellor",
  name: "Job Handler",
  icon: "schedule",
  endpoints: {
    nav: {
      route_prefixes: ["/system/chancellor"],
      access: "access.system.chancellor",
      nav: [
        { id: "schedules", label_key: "system.jobs.nav", href: "/system/chancellor/job-schedules", icon: "schedule", default: true },
        { id: "runs", label_key: "system.runs.nav", href: "/system/chancellor/runs", icon: "list-checks" },
        { id: "triggers", label_key: "system.jobs.nav_triggers", href: "/system/chancellor/triggers", icon: "list-checks" },
      ],
      routes: [
        { route: "/system/chancellor/job-schedules", kind: "list", entity: "job_schedule" },
        { route: "/system/chancellor/job-schedules/create", kind: "create", entity: "job_schedule" },
        { route: "/system/chancellor/runs", kind: "list", entity: "job_run" },
        { route: "/system/chancellor/triggers", kind: "list", entity: "job_trigger" },
        { route: "/system/chancellor/triggers/create", kind: "create", entity: "job_trigger" },
      ],
      sheets: [
        { key: "chancellor.runDetail", component_url: "/svc/chancellor/api/v1/module-assets/jobs-page.js" },
      ],
    },
  },
});

const crmRow = svc({
  code: "crm",
  name: "CRM",
  part_of: "crm",
  icon: "users",
  endpoints: {
    nav: {
      route_prefixes: ["/crm"],
      access: "access.crm",
      nav: [
        { id: "customers", label_key: "system.customers.nav", href: "/crm/customers", default: true },
      ],
      routes: [
        { route: "/crm/customers", kind: "list", entity: "customer" },
      ],
    },
  },
});

/** A service that declared NO nav — passes through unfiltered. */
const headlessRow = svc({ code: "emailsender", name: "Email Sender" });

function setup(rows: Record<string, unknown>[]) {
  mockRegistry.findAll.mockResolvedValue(rows);
  mockTranslations.getI18nDict.mockClear();
  mockTranslations.getI18nDict.mockResolvedValue({ data: {}, etag: "e", cached_at: 0 });
}

/** Stub the translations feed per scope — `{ scope: { key: value } }`. */
function setupDicts(dictsByScope: Record<string, Record<string, string>>) {
  mockTranslations.getI18nDict.mockImplementation((scope: string) =>
    Promise.resolve({ data: dictsByScope[scope] ?? {}, etag: "e", cached_at: 0 }),
  );
}

const list = (permissions: string[] = []) =>
  new ModuleDiscoveryService().list({ permissions: new Set(permissions) });

describe("ModuleDiscoveryService — derived-leaf access filtering", () => {
  it("a module wildcard covers every leaf — nav, routes, sheets whole", async () => {
    setup([jobRow]);
    const { modules } = await list(["access.system.chancellor.*"]);
    const job = modules[0];
    expect(job.nav?.map((l) => l.id)).toEqual(["schedules", "runs", "triggers"]);
    expect(job.routes?.map((r) => r.route)).toEqual([
      "/system/chancellor/job-schedules",
      "/system/chancellor/job-schedules/create",
      "/system/chancellor/runs",
      "/system/chancellor/triggers",
      "/system/chancellor/triggers/create",
    ]);
    expect(job.sheets?.map((s) => s.key)).toEqual(["chancellor.runDetail"]);
    // The default flag rides the nav item through the filter.
    expect((job.nav?.[0] as { default?: boolean }).default).toBe(true);
  });

  it("an app wildcard covers every module under it — system AND nothing else", async () => {
    setup([settingsRow, jobRow, crmRow]);
    const { modules } = await list(["access.system.*"]);
    const ids = modules.map((m) => m.id);
    expect(ids).toContain("settings");
    expect(ids).toContain("chancellor");
    // crm is a different app root — present only as an inaccessible
    // reveal entry, never navigable.
    const crm = modules.find((m) => m.id === "crm");
    expect(crm?.accessible).toBe(false);
  });

  it("an exact leaf grant keeps only that leaf — module still visible", async () => {
    setup([jobRow]);
    const { modules } = await list(["access.system.chancellor.triggers"]);
    expect(modules).toHaveLength(1);
    const job = modules[0];
    expect(job.nav?.map((l) => l.id)).toEqual(["triggers"]);
    expect(job.routes?.map((r) => r.route)).toEqual([
      "/system/chancellor/triggers",
      "/system/chancellor/triggers/create", // create collapses into the triggers leaf
    ]);
    expect(job.sheets).toEqual([]); // sheet key is its own leaf
  });

  it("a bare namespace grant covers NOTHING — the module stays only as an accessible:false reveal entry", async () => {
    setup([jobRow]);
    const { modules } = await list(["access.system.chancellor"]);
    expect(modules).toHaveLength(1);
    const job = modules[0];
    expect(job.accessible).toBe(false);
    expect(job.nav).toEqual([]);
    // Every dropped leaf rides nav_hidden — the launcher's reveal switch.
    expect(job.nav_hidden?.map((l) => l.id)).toEqual(["schedules", "runs", "triggers"]);
  });

  it("a leaf grant in a sibling module does NOT leak — the sibling stays accessible:false", async () => {
    setup([settingsRow, jobRow]);
    const { modules } = await list(["access.system.chancellor.triggers"]);
    expect(modules.map((m) => m.id)).toEqual(["settings", "chancellor"]);
    expect(modules[0].accessible).toBe(false);
    expect(modules[1].accessible).toBeUndefined();
  });

  it("settings leaves filter per-grant — only the granted tabs survive", async () => {
    setup([settingsRow]);
    const { modules } = await list(["access.system.settings.roles"]);
    const settings = modules[0];
    expect(settings.nav?.map((l) => l.id)).toEqual(["roles"]);
    expect(settings.routes?.map((r) => r.route)).toEqual([
      "/system/settings/roles",
      "/system/settings/roles/[uuid]",
      "/system/settings/roles/create",
    ]);
    // The other settings tabs surface in nav_hidden for the reveal switch.
    expect(settings.nav_hidden?.some((l) => l.id === "users")).toBe(true);
    expect(settings.nav_hidden?.some((l) => l.id === "roles")).toBe(false);
  });

  it("a leaf grant keeps the parent group header alive", async () => {
    const grouped = svc({
      code: "chancellor",
      endpoints: {
        nav: {
          route_prefixes: ["/system/chancellor"],
          access: "access.system.chancellor",
          nav: [
            {
              kind: "group",
              id: "admin",
              label_key: "system.admin.nav",
              children: [
                { id: "flags", label_key: "system.flags.nav", href: "/system/chancellor/admin/flags", default: true },
                { id: "quotas", label_key: "system.quotas.nav", href: "/system/chancellor/admin/quotas" },
              ],
            },
          ],
          routes: [
            { route: "/system/chancellor/admin/flags", kind: "page" },
            { route: "/system/chancellor/admin/quotas", kind: "page" },
          ],
        },
      },
    });
    setup([grouped]);
    const { modules } = await list(["access.system.chancellor.admin.flags"]);
    const admin = modules[0].nav?.[0] as { id?: string; children?: { id: string }[] } | undefined;
    // The parent href IS a leaf (flags) — covered → kept with only the
    // reachable child; the dropped sibling surfaces in nav_hidden.
    expect(admin?.id).toBe("admin");
    expect(admin?.children?.map((c) => c.id)).toEqual(["flags"]);
    expect(modules[0].nav_hidden).toEqual([
      expect.objectContaining({
        id: "admin",
        children: [expect.objectContaining({ id: "quotas", href: "/system/chancellor/admin/quotas" })],
      }),
    ]);
  });

  it("a sub-namespace wildcard covers a whole subtree", async () => {
    const grouped = svc({
      code: "chancellor",
      endpoints: {
        nav: {
          route_prefixes: ["/system/chancellor"],
          access: "access.system.chancellor",
          nav: [
            {
              kind: "group",
              id: "admin",
              label_key: "system.admin.nav",
              children: [
                { id: "flags", label_key: "system.flags.nav", href: "/system/chancellor/admin/flags", default: true },
                { id: "quotas", label_key: "system.quotas.nav", href: "/system/chancellor/admin/quotas" },
              ],
            },
            { id: "runs", label_key: "system.runs.nav", href: "/system/chancellor/runs" },
          ],
          routes: [
            { route: "/system/chancellor/admin/flags", kind: "page" },
            { route: "/system/chancellor/admin/quotas", kind: "page" },
            { route: "/system/chancellor/runs", kind: "list", entity: "job_run" },
          ],
        },
      },
    });
    setup([grouped]);
    const { modules } = await list(["access.system.chancellor.admin.*"]);
    const admin = modules[0].nav?.[0] as { id?: string; children?: { id: string }[] } | undefined;
    expect(admin?.children?.map((c) => c.id)).toEqual(["flags", "quotas"]);
    expect(modules[0].nav?.map((l) => l.id)).toEqual(["admin"]);
    expect(modules[0].nav_hidden?.map((l) => l.id)).toEqual(["runs"]);
  });

  it("crm leaves key on the collapsed namespace — access.crm.* covers the self-rooted module", async () => {
    setup([crmRow]);
    const { modules } = await list(["access.crm.*"]);
    const crm = modules[0];
    expect(crm.nav?.map((l) => l.id)).toEqual(["customers"]);
    // Exactly one prefix per module is the ratified contract — the access
    // namespace derives from the module and every leaf lives strictly
    // under it (the multi-prefix premise this test once encoded is dead).
    expect(crm.routes?.map((r) => r.route)).toEqual(["/crm/customers"]);
  });

  it("an exact crm leaf keeps that page inside access.crm", async () => {
    setup([crmRow]);
    const { modules } = await list(["access.crm.customers"]);
    expect(modules[0].nav?.map((l) => l.id)).toEqual(["customers"]);
  });

  it("admin-ness buys nothing — no grants, declared modules stay inaccessible", async () => {
    setup([settingsRow, jobRow, headlessRow]);
    const { modules } = await list([]);
    const byId = new Map(modules.map((m) => [m.id, m]));
    expect(byId.get("emailsender")?.accessible).toBeUndefined(); // headless passes through
    expect(byId.get("settings")?.accessible).toBe(false);
    expect(byId.get("chancellor")?.accessible).toBe(false);
  });

  it("anonymous (no user) — declared modules are inaccessible, headless passes through", async () => {
    setup([settingsRow, jobRow, headlessRow]);
    const { modules } = await new ModuleDiscoveryService().list(undefined);
    const byId = new Map(modules.map((m) => [m.id, m]));
    expect(byId.get("emailsender")?.accessible).toBeUndefined();
    expect(byId.get("settings")?.accessible).toBe(false);
    expect(byId.get("chancellor")?.accessible).toBe(false);
  });
});

describe("ModuleDiscoveryService — labels seed", () => {
  it("resolves every declared label_key — module, nav, hidden leaves, routes, sheets", async () => {
    const row = svc({
      code: "chancellor",
      name: "Process Management",
      label_key: "system.module.name",
      endpoints: {
        nav: {
          route_prefixes: ["/system/chancellor"],
          access: "access.system.chancellor",
          nav: [
            { id: "schedules", label_key: "system.jobs.nav", href: "/system/chancellor/job-schedules", default: true },
            { id: "rules", label_key: "system.rules.nav", href: "/system/chancellor/triggers" },
          ],
          routes: [
            { route: "/system/chancellor/job-schedules", kind: "list", label_key: "system.jobs.nav" },
            { route: "/system/chancellor/triggers", kind: "list", label_key: "system.rules.nav" },
            { route: "/system/chancellor/triggers/create", kind: "create", label_key: "system.rules.new" },
          ],
          sheets: [
            { key: "chancellor.runDetail", component_url: "/svc/chancellor/api/v1/module-assets/jobs-page.js", label_key: "system.run.sheet" },
          ],
        },
      },
    });
    setup([row]);
    setupDicts({
      system: {
        "system.module.name": "Process Management",
        "system.jobs.nav": "Schedules",
        "system.rules.nav": "Rules",
        "system.rules.new": "New rule",
        "system.run.sheet": "Run detail",
      },
    });
    const { labels } = await list(["access.system.chancellor.triggers"]); // only 'triggers' survives the filter
    expect(labels).toEqual({
      "system.module.name": "Process Management",
      "system.jobs.nav": "Schedules",
      "system.rules.nav": "Rules",
      "system.rules.new": "New rule",
      "system.run.sheet": "Run detail",
    });
    // One dict fetch per scope regardless of key count.
    expect(mockTranslations.getI18nDict).toHaveBeenCalledTimes(1);
    expect(mockTranslations.getI18nDict).toHaveBeenCalledWith("system", "en-GB");
  });

  it("resolves cross-scope references — app.*/system.* cited by service nav", async () => {
    const row = svc({
      code: "crm",
      part_of: "crm",
      endpoints: {
        nav: {
          route_prefixes: ["/crm"],
          access: "access.crm",
          nav: [{ id: "customers", label_key: "system.customers.nav", href: "/crm/customers", default: true }],
          routes: [
            { route: "/crm/customers", kind: "list" },
            { route: "/crm/customers/create", kind: "create", label_key: "app.common.new" },
          ],
        },
      },
    });
    setup([row]);
    setupDicts({
      system: { "system.customers.nav": "Customers" },
      app: { "app.common.new": "New" },
    });
    const { labels } = await list(["access.crm.*"]);
    expect(labels["system.customers.nav"]).toBe("Customers");
    expect(labels["app.common.new"]).toBe("New");
    expect(mockTranslations.getI18nDict).toHaveBeenCalledWith("system", "en-GB");
    expect(mockTranslations.getI18nDict).toHaveBeenCalledWith("app", "en-GB");
  });

  it("passes the requested language through to every dict fetch", async () => {
    setup([jobRow]);
    setupDicts({ system: { "system.jobs.nav": "Pianificazioni" } });
    const { labels } = await new ModuleDiscoveryService().list(
      { permissions: new Set(["access.system.chancellor.*"]) },
      "it-IT",
    );
    expect(labels["system.jobs.nav"]).toBe("Pianificazioni");
    expect(mockTranslations.getI18nDict).toHaveBeenCalledWith("system", "it-IT");
  });

  it("a missing key is omitted — the FE falls back (raw key / module name)", async () => {
    setup([jobRow]);
    setupDicts({ system: { "system.jobs.nav": "Schedules" } }); // runs/rules keys absent
    const { labels } = await list(["access.system.chancellor.*"]);
    expect(labels["system.jobs.nav"]).toBe("Schedules");
    expect(labels).not.toHaveProperty("system.runs.nav");
    expect(labels).not.toHaveProperty("system.rules.nav");
  });

  it("a scope that fails to resolve is contained — other scopes still resolve", async () => {
    const row = svc({
      code: "crm",
      part_of: "crm",
      label_key: "system.module.name",
      endpoints: {
        nav: {
          route_prefixes: ["/crm"],
          access: "access.crm",
          nav: [{ id: "customers", label_key: "system.customers.nav", href: "/crm/customers", default: true }],
          routes: [
            { route: "/crm/customers", kind: "list" },
            { route: "/crm/customers/create", kind: "create", label_key: "app.common.new" },
          ],
        },
      },
    });
    setup([row]);
    mockTranslations.getI18nDict.mockImplementation((scope: string) =>
      scope === "crm"
        ? Promise.reject(new Error("translations table missing"))
        : Promise.resolve({ data: { "app.common.new": "New" }, etag: "e", cached_at: 0 }),
    );
    const { modules, labels } = await list(["access.crm.*"]);
    expect(modules).toHaveLength(1); // census survives the scope failure
    expect(labels).toEqual({ "app.common.new": "New" });
  });
});

describe("ModuleDiscoveryService — icon materialization", () => {
  /**
   * `icon` is OPTIONAL in the declaration — emission fills nulls from
   * the kind map: dict→table-dictionary, list→table-2, create→file-plus, detail→text-cursor-input,
   * everything else→file-box. An authored icon always wins; nav leaves
   * inherit the icon of the route they point at. These assertions fail
   * against an emit that leaves `icon` undefined.
   */
  const dictSvc = svc({
    code: "crm",
    part_of: "crm",
    endpoints: {
      nav: {
        route_prefixes: ["/crm"],
        access: "access.crm",
        nav: [
          { id: "types", label_key: "system.types.nav", href: "/crm/settings/customer_types", default: true },
          { id: "custom", label_key: "system.custom.nav", href: "/crm/extras", icon: "star" },
          { id: "orphan", label_key: "system.orphan.nav", href: "/crm/archives" },
          {
            kind: "group",
            id: "group",
            label_key: "system.group.nav",
            children: [{ id: "child", label_key: "system.child.nav", href: "/crm/settings/customer_types" }],
          },
        ],
        routes: [
          { route: "/crm/settings/customer_types", kind: "dict", entity: "customer_type" },
          { route: "/crm/extras", kind: "list", entity: "extra", icon: "star" },
        ],
      },
    },
  });

  it("fills unset icons from kind — dict→table-dictionary — nav leaves inherit the pointed route's icon", async () => {
    setup([dictSvc]);
    const { modules } = await list(["access.crm.*"]);
    const m = modules[0];
    expect(m.routes?.find((r) => r.kind === "dict")?.icon).toBe("table-dictionary");
    expect(m.nav?.find((l) => l.id === "types")?.icon).toBe("table-dictionary");
    // Child leaves resolve through the same census map.
    expect((m.nav?.find((l) => l.id === "group") as { children?: { icon?: string }[] } | undefined)?.children?.[0]?.icon).toBe("table-dictionary");
    // Root-level structural groups materialize the box convention at emission.
    expect(m.nav?.find((l) => l.id === "group")?.icon).toBe("box");
    // A leaf with no matching route decl falls back to file-box.
    expect(m.nav?.find((l) => l.id === "orphan")?.icon).toBe("file-box");
  });

  it("an authored icon always wins — never overwritten", async () => {
    setup([dictSvc]);
    const { modules } = await list(["access.crm.*"]);
    const m = modules[0];
    expect(m.routes?.find((r) => r.route === "/crm/extras")?.icon).toBe("star");
    expect(m.nav?.find((l) => l.id === "custom")?.icon).toBe("star");
  });

  it("covers the kind vocabulary — list→table-2, create→file-plus, detail→text-cursor-input, page→file-box", async () => {
    const allSvc = svc({
      code: "all",
      part_of: "all",
      endpoints: {
        nav: {
          route_prefixes: ["/all"],
          access: "access.all",
          nav: [{ id: "home", label_key: "system.all_nav", href: "/all/items", default: true }],
          routes: [
            { route: "/all/items", kind: "list" },
            { route: "/all/items/create", kind: "create" },
            { route: "/all/items/[uuid]", kind: "detail" },
            { route: "/all/panel", kind: "page" },
          ],
        },
      },
    });
    setup([allSvc]);
    const { modules } = await list(["access.all.*"]);
    const icon = Object.fromEntries((modules[0].routes ?? []).map((r) => [r.route, r.icon]));
    expect(icon["/all/items"]).toBe("table-2");
    expect(icon["/all/items/create"]).toBe("file-plus");
    expect(icon["/all/items/[uuid]"]).toBe("text-cursor-input");
    expect(icon["/all/panel"]).toBe("file-box");
    // The nav leaf inherits its route's resolved kind icon.
    expect(modules[0].nav?.find((l) => l.id === "home")?.icon).toBe("table-2");
  });

  it("nav_hidden leaves materialize too — the launcher reveal shows the same icon", async () => {
    setup([dictSvc]);
    // Grant only the /crm/extras leaf — the dict leaf lands in nav_hidden
    // but still resolves its declared route's kind icon.
    const { modules } = await list(["access.crm.extras"]);
    const m = modules[0];
    expect((m.nav_hidden?.find((l) => (l as { href?: string }).href === "/crm/settings/customer_types") as { icon?: string } | undefined)?.icon).toBe("table-dictionary");
  });
});

describe("ModuleDiscoveryService — entity ownership (endpoints.entities)", () => {
  it("serves endpoints.entities verbatim — the FE's entity→service source", async () => {
    const row = svc({
      code: "chancellor",
      name: "Job Handler",
      endpoints: { entities: ["job_trigger", "job_schedule", "job_run"] },
    });
    setup([row]);
    const { modules } = await list([]);
    expect(modules[0].entities).toEqual(["job_trigger", "job_schedule", "job_run"]);
  });

  it("absent declaration → field omitted, never an empty list", async () => {
    setup([svc({ code: "bare", name: "Bare" })]);
    const { modules } = await list([]);
    expect(modules[0].entities).toBeUndefined();
  });

  it("the gateway row delegates its dict to 'system' — api owns no translations schema", async () => {
    setup([
      svc({
        code: "api",
        name: "API Gateway",
        is_reserved: true,
        endpoints: { events: { emits: [{ subject: "events.api.user.>" }] } },
      }),
    ]);
    const { modules } = await list([]);
    expect(modules[0].id).toBe("api");
    expect(modules[0].translations_module).toBe("system");
  });

  it("services without a dict delegate omit translations_module — id IS the schema", async () => {
    setup([svc({ code: "crm", name: "CRM" })]);
    const { modules } = await list([]);
    expect(modules[0].translations_module).toBeUndefined();
  });

  it("a headless service still publishes its owned entities — the page-less case the map exists for", async () => {
    const headless = svc({
      code: "emailsender",
      name: "Email Sender",
      endpoints: { entities: ["provider", "email_template"] },
    });
    setup([headless]);
    const { modules } = await list([]);
    expect(modules[0].entities).toEqual(["provider", "email_template"]);
  });
});

describe("ModuleDiscoveryService — recursive virtual-group access regression", () => {
  const recursiveJobRow = svc({
    code: "chancellor",
    endpoints: {
      nav: {
        route_prefixes: ["/system/chancellor"],
        access: "access.system.chancellor",
        nav: [
          {
            kind: "group",
            id: "operations",
            label_key: "system.job_operations.nav",
            children: [
              { id: "schedules", label_key: "system.jobs.nav", href: "/system/chancellor/job-schedules", default: true },
            ],
          },
          {
            kind: "group",
            id: "settings",
            label_key: "system.job_settings.nav",
            children: [
              { id: "sequences", label_key: "system.job_sequences.nav", href: "/system/chancellor/settings/sequences" },
            ],
          },
        ],
        routes: [
          { route: "/system/chancellor/job-schedules", kind: "list", entity: "job_schedule" },
          { route: "/system/chancellor/settings/sequences", kind: "list", entity: "sequence" },
        ],
      },
    },
  });

  it("access.system.chancellor.* exposes nested job settings under the job namespace", async () => {
    setup([recursiveJobRow]);
    const { modules } = await list(["access.system.chancellor.*"]);
    const settings = modules[0].nav?.find((l) => l.id === "settings") as { children?: { id: string }[] } | undefined;
    expect(settings?.children?.map((l) => l.id)).toEqual(["sequences"]);
    expect(modules[0].routes?.map((r) => r.route)).toContain("/system/chancellor/settings/sequences");
  });

  it("an exact job settings leaf grant sees only the nested job settings branch", async () => {
    setup([recursiveJobRow]);
    const { modules } = await list(["access.system.chancellor.settings.sequences"]);
    const settings = modules[0].nav?.find((l) => l.id === "settings") as { children?: { id: string }[] } | undefined;
    expect(settings?.children?.map((l) => l.id)).toEqual(["sequences"]);
    expect(modules[0].nav?.some((l) => l.id === "operations")).toBe(false);
  });

  it("access.system.settings.* does not leak into job-owned settings", async () => {
    setup([recursiveJobRow]);
    const { modules } = await list(["access.system.settings.*"]);
    expect(modules[0].accessible).toBe(false);
    expect(modules[0].nav).toEqual([]);
  });

  it("nav_hidden is a recursive parallel forest preserving the denied leaf's real group position", async () => {
    setup([recursiveJobRow]);
    const { modules } = await list(["access.system.chancellor.job-schedules"]);
    expect(modules[0].nav_hidden).toEqual([
      expect.objectContaining({
        id: "settings",
        children: [expect.objectContaining({ id: "sequences", href: "/system/chancellor/settings/sequences" })],
      }),
    ]);
  });
});

/**
 * Wave-3 contract — recursive virtual groups (parent B4):
 *  - groups are hrefless structure; the filter never crashes on them
 *  - a group survives while at least one visible descendant leaf exists
 *  - nav_hidden is a PARALLEL RECURSIVE FOREST: each denied leaf keeps
 *    the minimum ancestor shells reconstructing its real path — never a
 *    flat append-only list
 *  - legacy `siblings` registry blocks emit NO `<code>-settings` modules
 */
const recursiveCrmRow = svc({
  code: "crm",
  name: "CRM",
  part_of: "crm",
  icon: "users",
  endpoints: {
    nav: {
      route_prefixes: ["/crm"],
      access: "access.crm",
      default_operational_group: "customer_management",
      nav: [
        {
          kind: "group", id: "customer_management", label_key: "app.test.fixture.customer_management",
          children: [
            { id: "customers", label_key: "app.test.fixture.customers", href: "/crm/customers", default: true },
            { id: "accounts", label_key: "app.test.fixture.customer_accounts", href: "/crm/customer_accounts" },
          ],
        },
        {
          kind: "group", id: "settings", label_key: "app.test.fixture.settings",
          children: [
            {
              kind: "group", id: "enumerators", label_key: "app.nav.enumerators",
              children: [
                { id: "customer_types", label_key: "app.test.fixture.customer_types", href: "/crm/settings/customer_types" },
              ],
            },
            { id: "sequences", label_key: "app.test.fixture.sequences", href: "/crm/settings/sequences" },
          ],
        },
      ],
      routes: [
        { route: "/crm/customers", kind: "list", entity: "customer" },
        { route: "/crm/customer_accounts", kind: "list", entity: "customer_account" },
        { route: "/crm/settings/customer_types", kind: "dict", entity: "customer_type" },
        { route: "/crm/settings/sequences", kind: "list", entity: "sequence" },
      ],
    },
  },
});

const legacySiblingsRow = svc({
  code: "crmlegacy",
  name: "CRMLegacy",
  part_of: "crm",
  endpoints: {
    nav: {
      route_prefixes: ["/crm"],
      access: "access.crm",
      nav: [{ id: "customers", label_key: "app.test.fixture.customers", href: "/crm/customers" }],
      routes: [{ route: "/crm/customers", kind: "list", entity: "customer" }],
      siblings: [
        {
          id: "settings",
          label_key: "app.test.fixture.settings",
          route_prefixes: ["/crm/settings"],
          nav: [{ id: "sequences", label_key: "app.test.fixture.sequences", href: "/crm/settings/sequences" }],
          routes: [{ route: "/crm/settings/sequences", kind: "list", entity: "sequence" }],
        },
      ],
    },
  },
});

describe("recursive virtual groups — wave-3 census contract", () => {
  it("serves recursive groups without crashing — structure survives access grant whole", async () => {
    setup([recursiveCrmRow]);
    const { modules } = await list(["access.crm.*"]);
    const crm = modules[0];
    const rootIds = crm.nav?.map((n) => n.id);
    expect(rootIds).toEqual(["customer_management", "settings"]);
    const cm = crm.nav?.[0] as { children?: { id: string }[] };
    expect(cm.children?.map((c) => c.id)).toEqual(["customers", "accounts"]);
    const settings = crm.nav?.[1] as { children?: { id: string; children?: { id: string }[] }[] };
    expect(settings.children?.map((c) => c.id)).toEqual(["enumerators", "sequences"]);
    expect(settings.children?.[0].children?.map((c) => c.id)).toEqual(["customer_types"]);
  });

  it("denied leaves reconstruct in the hidden forest with multi-level shells — shells are hrefless", async () => {
    setup([recursiveCrmRow]);
    // customers only — accounts/types/sequences denied.
    const { modules } = await list(["access.crm.customers"]);
    const crm = modules[0];
    // visible: customer_management survives with customers only; settings dropped whole.
    expect(crm.nav?.map((n) => n.id)).toEqual(["customer_management"]);
    const cm = crm.nav?.[0] as { children?: { id: string }[] };
    expect(cm.children?.map((c) => c.id)).toEqual(["customers"]);
    // hidden forest: parallel shells, never a flat leaf list — the deep
    // enumerators nesting reconstructs root-first (the child-01 regression
    // block covers the single-level case; this is the deep-shell contract).
    const hidden = crm.nav_hidden ?? [];
    const hiddenCm = hidden.find((n) => n.id === "customer_management") as { children?: { id: string; href?: string }[] } | undefined;
    expect(hiddenCm).toBeDefined();
    expect((hiddenCm as unknown as { href?: string }).href).toBeUndefined();
    expect(hiddenCm?.children?.map((c) => c.id)).toEqual(["accounts"]);
    const hiddenSettings = hidden.find((n) => n.id === "settings") as { children?: { id: string; children?: { id: string }[] }[] } | undefined;
    expect(hiddenSettings).toBeDefined();
    const enumShell = hiddenSettings?.children?.find((c) => c.id === "enumerators");
    expect(enumShell?.children?.map((c) => c.id)).toEqual(["customer_types"]);
    expect(hiddenSettings?.children?.some((c) => c.id === "sequences")).toBe(true);
  });

  it("a fully-denied group drops from the visible forest entirely", async () => {
    setup([recursiveCrmRow]);
    const { modules } = await list(["access.crm.customers", "access.crm.customer_accounts"]);
    const crm = modules[0];
    expect(crm.nav?.map((n) => n.id)).toEqual(["customer_management"]);
    expect(crm.nav?.some((n) => n.id === "settings")).toBe(false);
  });

  it("legacy siblings registry blocks emit no <code>-settings sibling modules", async () => {
    setup([legacySiblingsRow]);
    const { modules } = await list(["access.crm.*"]);
    expect(modules.some((m) => m.id === "crmlegacy-settings")).toBe(false);
    expect(modules.filter((m) => m.id.includes("-")).length).toBe(0);
  });
});

describe("ModuleDiscoveryService — lane-coherent declaration pick", () => {
  // Two divergent replicas of the same code — the dev-fabric reality the
  // hosting redesign is built around. The fleet declaration is the stale
  // one (master-only conformity), the lane carries the newer leaf.
  const fleetBedivere = svc({
    code: "bedivere",
    name: "Bedivere",
    instance_id: "bedivere",
    endpoints: {
      nav: {
        route_prefixes: ["/system/bedivere"],
        access: "access.system.bedivere",
        nav: [
          { id: "conformity", label_key: "bedivere.nav.conformity", href: "/system/bedivere/conformity", icon: "shield", default: true },
        ],
        routes: [{ route: "/system/bedivere/conformity", kind: "page" }],
      },
    },
  });
  const laneBedivere = svc({
    code: "bedivere",
    name: "Bedivere",
    instance_id: "bedivere-security",
    endpoints: {
      nav: {
        route_prefixes: ["/system/bedivere"],
        access: "access.system.bedivere",
        nav: [
          { id: "conformity", label_key: "bedivere.nav.conformity", href: "/system/bedivere/conformity", icon: "shield", default: true },
          { id: "integrity", label_key: "bedivere.nav.integrity", href: "/system/bedivere/conformity/integrity", icon: "link" },
        ],
        routes: [
          { route: "/system/bedivere/conformity", kind: "page" },
          { route: "/system/bedivere/conformity/integrity", kind: "page" },
        ],
      },
    },
  });
  const perms = ["access.system.bedivere.*"];
  const listWithPin = (pin?: string) =>
    new ModuleDiscoveryService().list({ permissions: new Set(perms) }, "en-GB", pin);

  it("unpinned, lane-born gateway: the lane instance declaration wins for its code", async () => {
    laneSuffixMock.mockReturnValue("security");
    setup([fleetBedivere, laneBedivere]);
    const { modules } = await listWithPin();
    const bed = modules.find((m) => m.id === "bedivere");
    expect(bed?.nav?.map((l) => l.id)).toEqual(["conformity", "integrity"]);
    laneSuffixMock.mockReturnValue(null);
  });

  it("an explicit pin still beats the lane preference — the header is the stronger signal", async () => {
    laneSuffixMock.mockReturnValue("security");
    setup([fleetBedivere, laneBedivere]);
    const { modules } = await listWithPin("bedivere");
    const bed = modules.find((m) => m.id === "bedivere");
    expect(bed?.nav?.map((l) => l.id)).toEqual(["conformity"]);
    laneSuffixMock.mockReturnValue(null);
  });

  it("lane-born gateway falls back to the deterministic pick when its lane runs no instance of that code", async () => {
    laneSuffixMock.mockReturnValue("drivex");
    setup([fleetBedivere, laneBedivere]);
    const { modules } = await listWithPin();
    const bed = modules.find((m) => m.id === "bedivere");
    expect(bed?.nav?.map((l) => l.id)).toEqual(["conformity"]);
    laneSuffixMock.mockReturnValue(null);
  });

  it("fleet gateway (no lane suffix) keeps the deterministic pick — production shape unchanged", async () => {
    laneSuffixMock.mockReturnValue(null);
    setup([fleetBedivere, laneBedivere]);
    const { modules } = await listWithPin();
    const bed = modules.find((m) => m.id === "bedivere");
    expect(bed?.nav?.map((l) => l.id)).toEqual(["conformity"]);
  });
});
