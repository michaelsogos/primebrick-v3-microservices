/**
 * The ai module's nav self-declaration — persisted verbatim into
 * service_registry.endpoints.nav at registration.
 *
 * `part_of === 'system'` ⇒ primary prefix `/system/nimue`, access namespace
 * `access.system.nimue` — `accessNamespace(code, partOf)` derives it and
 * the enrollment validator requires the declaration to carry it. Every
 * leaf's access key is DERIVED from its route (`/system/nimue/console` ⇒
 * `access.system.nimue.console`; sheets `nimue.<name>` ⇒
 * `access.system.nimue.<name>`). The bare prefix `/system/nimue` is the
 * namespace root — never a page (R4-rejected); GOTO(module) resolves the
 * `default` leaf — the console.
 *
 * Sheet keys are module-namespaced (`nimue.<name>`) — `validateNavDeclaration`
 * (enforced at enrollment AND by src/__tests__/nav-declaration.test.ts)
 * rejects keys outside the `nimue.*` namespace, so services can never collide
 * on an open-sheet address. The sheet engine is host-side; the mountSheet
 * export of ai-sheets.js owns the content.
 */
import type { ModuleNavDeclaration } from "@primebrick/sdk";

export const AI_NAV: ModuleNavDeclaration = {
  route_prefixes: ["/system/nimue"],
  access: "access.system.nimue",
  nav: [
    { id: "assistant", label_key: "nimue.nav.assistant", href: "/system/nimue/assistant", icon: "sparkles" },
    { id: "console", label_key: "nimue.nav", href: "/system/nimue/console", icon: "brain-circuit", default: true },
    { id: "docs-index", label_key: "nimue.nav.docs_index", href: "/system/nimue/docs-index", icon: "book-search" },
  ],
  routes: [
    // Remote module-owned pages — the FE shells resolve these decls from
    // the routes census and mount the chunk via RemotePageMount; the chunk
    // dispatches on ctx.nav.route (job-handler precedent).
    {
      route: "/system/nimue/assistant",
      kind: "page",
      // NO label_key — the surface is 1:1 with the nav leaf: the canonical
      // PageHeader fallback derives the H1/tab title from the leaf by href,
      // so the name can never drift into two hand-authored copies (L1.NAMING
      // — user decree 2026-12-17: the name lives in ai.nav.assistant only).
      description_key: "nimue.assistant.description",
      component_url: "/svc/nimue/api/v1/module-assets/ai-pages.js",
      component_format: "esm-mount",
    },
    {
      route: "/system/nimue/console",
      kind: "page",
      label_key: "nimue.console.title",
      description_key: "nimue.console.description",
      component_url: "/svc/nimue/api/v1/module-assets/ai-pages.js",
      component_format: "esm-mount",
    },
    {
      route: "/system/nimue/docs-index",
      kind: "page",
      label_key: "nimue.docs.title",
      description_key: "nimue.docs.description",
      component_url: "/svc/nimue/api/v1/module-assets/ai-pages.js",
      component_format: "esm-mount",
    },
  ],
  // Remote sheet panels — declared by the owning service, resolved globally
  // by key, mounted at runtime by the host's sheet engine. The host owns
  // the chrome; the content is ai-domain.
  sheets: [
    {
      key: "nimue.modelTestReport",
      component_url: "/svc/nimue/api/v1/module-assets/ai-sheets.js",
      component_format: "esm-mount",
    },
    {
      key: "nimue.modelCache",
      component_url: "/svc/nimue/api/v1/module-assets/ai-sheets.js",
      component_format: "esm-mount",
    },
    {
      key: "nimue.cerebellum",
      component_url: "/svc/nimue/api/v1/module-assets/ai-sheets.js",
      component_format: "esm-mount",
    },
    {
      key: "nimue.modelImport",
      component_url: "/svc/nimue/api/v1/module-assets/ai-sheets.js",
      component_format: "esm-mount",
    },
  ],
};
