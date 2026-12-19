/**
 * The herald module's nav self-declaration — persisted verbatim into
 * service_registry.endpoints.nav at registration.
 *
 * Route paths are DERIVED via `entityPaths`, never literals: that helper is
 * the single constructor of the `/{list}` / `/{list}/create` /
 * `/{list}/[param]` shape, and the shared `validateNavDeclaration` (enforced
 * at enrollment AND by src/__tests__/nav-declaration.test.ts) rejects
 * hand-written divergence — singular list leaves, `/new` creates, nav links
 * resolving to no declared route.
 *
 * `part_of === 'system'` ⇒ access namespace `access.system.herald` —
 * `accessNamespace(code, partOf)` derives it and the enrollment validator
 * requires the declaration to carry it. Every leaf's access key is
 * DERIVED from its route (`/system/herald/providers` ⇒
 * `access.system.herald.providers`) — item `access` is not
 * declarable. The module is visible iff at least one leaf key is
 * covered by the user's grants (exact or `*` wildcard); `default: true`
 * flags the leaf GOTO(module) lands on.
 *
 * The providers list is the standard host-rendered `EntityTablePage`
 * archetype (`kind:"list"` — no `component_url`); create/edit are the
 * module-owned remote forms mounted from `herald-pages.js`, which
 * dispatches on `ctx.nav.route` and reads the record uuid from
 * `ctx.components.params` (injected by the host `[uuid]` shim).
 */
import { entityPaths, type ModuleNavDeclaration } from "@primebrick/sdk";

const providersPaths = entityPaths("/system/herald", "providers");
const templatesPaths = entityPaths("/system/herald", "templates");
const rulesPaths = entityPaths("/system/herald", "rules");

export const HERALD_NAV: ModuleNavDeclaration = {
  route_prefixes: ["/system/herald"],
  access: "access.system.herald",
  nav: [
    { id: "providers", label_key: "herald.nav.providers", href: providersPaths.list, icon: "mail", default: true },
    { id: "templates", label_key: "herald.nav.templates", href: templatesPaths.list, icon: "layout-template" },
    { id: "rules", label_key: "herald.nav.rules", href: rulesPaths.list, icon: "bell" },
  ],
  routes: [
    // Host-rendered EntityTablePage list — the standard archetype,
    // delivered statically by the FE; the service declares ownership.
    { route: providersPaths.list, kind: "list", entity: "provider", label_key: "herald.nav.providers" },
    // The custom surfaces: provider create/edit forms ride the
    // esm-mount chunk, dispatched on ctx.nav.route (create) and hydrated
    // from ctx.components.params.uuid (detail).
    {
      route: providersPaths.create,
      kind: "create",
      entity: "provider",
      label_key: "herald.providers.create_provider",
      component_url: "/svc/herald/api/v1/module-assets/herald-pages.js",
      component_format: "esm-mount",
    },
    {
      route: providersPaths.detail,
      kind: "detail",
      entity: "provider",
      label_key: "herald.providers.edit_provider",
      component_url: "/svc/herald/api/v1/module-assets/herald-pages.js",
      component_format: "esm-mount",
    },
    // email_template surfaces — same split as providers: host-rendered
    // list, module-owned remote create/edit forms on the same chunk.
    { route: templatesPaths.list, kind: "list", entity: "email_template", label_key: "herald.nav.templates" },
    {
      route: templatesPaths.create,
      kind: "create",
      entity: "email_template",
      label_key: "herald.templates.create_template",
      component_url: "/svc/herald/api/v1/module-assets/herald-pages.js",
      component_format: "esm-mount",
    },
    {
      route: templatesPaths.detail,
      kind: "detail",
      entity: "email_template",
      label_key: "herald.templates.edit_template",
      component_url: "/svc/herald/api/v1/module-assets/herald-pages.js",
      component_format: "esm-mount",
    },
    // notification_rule surfaces — same split as providers/templates:
    // host-rendered list, module-owned remote authoring form (the ratified
    // rule UX — template picker+preview, language mode, recipients editor,
    // census-driven event picker — is bespoke, never the generic form).
    { route: rulesPaths.list, kind: "list", entity: "notification_rule", label_key: "herald.nav.rules" },
    {
      route: rulesPaths.create,
      kind: "create",
      entity: "notification_rule",
      label_key: "herald.rules.create_rule",
      component_url: "/svc/herald/api/v1/module-assets/herald-pages.js",
      component_format: "esm-mount",
    },
    {
      route: rulesPaths.detail,
      kind: "detail",
      entity: "notification_rule",
      label_key: "herald.rules.edit_rule",
      component_url: "/svc/herald/api/v1/module-assets/herald-pages.js",
      component_format: "esm-mount",
    },
  ],
};
