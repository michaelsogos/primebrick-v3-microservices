/**
 * The blaise module's nav self-declaration — the SEED tree the entity
 * derivation merges into (create-microservice: deriveEntityNav requires
 * the authored seed — `if (!nav) return nav`). Empty leaves by design:
 * every entity leaf/list/create route is derived from the SAME entity
 * declarations that serve the CRUD — never restated here.
 *
 * `part_of === 'system'` ⇒ access namespace `access.system.blaise` —
 * the enrollment validator requires the declaration to carry it.
 */
import { entityPaths, type ModuleNavDeclaration } from "@primebrick/sdk";

const templatesPaths = entityPaths("/system/blaise", "document_templates");

export const BLAISE_NAV: ModuleNavDeclaration = {
  route_prefixes: ["/system/blaise"],
  access: "access.system.blaise",
  nav: [
    // Cosmetic-only authoring: structure is DERIVED from the entity
    // declarations (placement/leaf/routes) — this leaf merges by href and
    // contributes the `default: true` flag the enrollment validator
    // requires exactly once (GOTO(module) resolves to it).
    { id: "document_templates", label_key: "blaise.document_templates.nav", href: templatesPaths.list, icon: "file-text", default: true },
  ],
  routes: [],
};
