/**
 * The bedivere module's nav self-declaration — persisted verbatim into
 * service_registry.endpoints.nav at registration.
 *
 * P6-M5 (arch-compliance-center-document-generation, ratifiche D1-A/D2-A
 * 2026-12-26): bedivere is the conformity home — the conformity page is a
 * module-owned remote surface (`kind:"page"`, esm-mount) composing ONLY the
 * standard entity APIs (compliance_artifact archive, service_registry_ref
 * privacy census, security_anomaly evidence) — zero custom RPC in slice-1
 * (contract item 9). Copy enabling-binding (seed Q5): the page shows state
 * and evidence — never legal verdicts, never the word "certified".
 *
 * `part_of === 'system'` ⇒ access namespace `access.system.bedivere` —
 * herald mirror. Every leaf access key derives from its route; item access
 * is never declarable. The module is visible iff at least one leaf key is
 * covered by the user's grants.
 */
import { entityPaths, type ModuleNavDeclaration } from "@primebrick/sdk";

const artifactsPaths = entityPaths("/system/bedivere", "compliance_artifacts");

export const BEDIVERE_NAV: ModuleNavDeclaration = {
  route_prefixes: ["/system/bedivere"],
  access: "access.system.bedivere",
  nav: [
    { id: "conformity", label_key: "bedivere.nav.conformity", href: "/system/bedivere/conformity", icon: "shield-check", default: true },
    { id: "conformity_security", label_key: "bedivere.nav.conformity_security", href: "/system/bedivere/conformity/security", icon: "shield-half" },
    { id: "conformity_integrity", label_key: "bedivere.nav.conformity_integrity", href: "/system/bedivere/conformity/integrity", icon: "link" },
    { id: "compliance_artifacts", label_key: "bedivere.nav.compliance_artifacts", href: artifactsPaths.list, icon: "archive" },
  ],
  routes: [
    // The conformity page — module-owned remote chunk, composes the entity
    // APIs client-side. The honest first slice of the conformity-center
    // seed: archive + privacy posture + anomaly evidence.
    {
      route: "/system/bedivere/conformity",
      kind: "page",
      label_key: "bedivere.nav.conformity",
      component_url: "/svc/bedivere/api/v1/module-assets/compliance-pages.js",
      component_format: "esm-mount",
    },
    // The archive as a host-rendered EntityTablePage list — the standard
    // archetype: the custody rows inspectable with the platform's native
    // table, zero module code shipped.
    { route: artifactsPaths.list, kind: "list", entity: "compliance_artifact", label_key: "bedivere.nav.compliance_artifacts" },
    // The security section of the conformity center — slice-A's living
    // section (arch-conformity-center DESIGN TIC DEFINITIVO 2027-01-01).
    // Same remote chunk: the PAGES dispatch inside compliance-pages.js
    // routes on ctx.nav.route. Further sections land with their slices.
    {
      route: "/system/bedivere/conformity/security",
      kind: "page",
      label_key: "bedivere.nav.conformity_security",
      component_url: "/svc/bedivere/api/v1/module-assets/compliance-pages.js",
      component_format: "esm-mount",
    },
    // The documents section — absorbs the slice-1 page's archive function
    // (design: the fuori-design download surface is not deleted, it is
    // absorbed into DOCUMENTI ED EVIDENZE). Entity-API composed, posture-
    // independent: alive from slice-A even before its posture controls land.
    {
      route: "/system/bedivere/conformity/documents",
      kind: "page",
      label_key: "bedivere.nav.conformity_documents",
      component_url: "/svc/bedivere/api/v1/module-assets/compliance-pages.js",
      component_format: "esm-mount",
    },
    // The integrity-and-audit section — SLICE-C WAVE C2's living section
    // (arch-conformity-center SLICE-C DESIGN DEFINITIVO 2027-01-01). Same
    // remote chunk, the PAGES dispatch routes on ctx.nav.route.
    {
      route: "/system/bedivere/conformity/integrity",
      kind: "page",
      label_key: "bedivere.nav.conformity_integrity",
      component_url: "/svc/bedivere/api/v1/module-assets/compliance-pages.js",
      component_format: "esm-mount",
    },
  ],
};
