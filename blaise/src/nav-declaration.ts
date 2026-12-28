/**
 * The blaise module's nav self-declaration — the SEED tree the entity
 * derivation merges into (create-microservice: deriveEntityNav requires
 * the authored seed — `if (!nav) return nav`). Empty leaves by design:
 * every entity leaf/list/create route is derived from the SAME entity
 * declarations that serve the CRUD — never restated here.
 *
 * Self-rooted product module (`part_of === 'blaise'` ⇒ prefix `/blaise`,
 * access namespace `access.blaise`) — the avalon precedent shape: ONE root
 * carrying the personal surface and the governance surface in a single
 * tree, per-leaf grants. The personal generation-requests page is the
 * ratified form (2026-12-28: "superficie personale di blaise, stessa forma
 * di I Miei File, fuori dall'area admin") — and the platform constraint
 * (one root per module, "roots are fused, never multi-rooted") makes
 * self-rooting the only coherent home for it.
 */
import { entityPaths, type ModuleNavDeclaration } from "@primebrick/sdk";

const templatesPaths = entityPaths("/blaise", "document_templates");

export const BLAISE_NAV: ModuleNavDeclaration = {
  route_prefixes: ["/blaise"],
  access: "access.blaise",
  nav: [
    // The personal surface — "le mie richieste": every user sees ONLY
    // their own generation rows (the data plane ownership-scopes by
    // construction, P9). The list reads the SAME generation_log entity
    // the diagnostics surface lists — one truth, two placements. Default
    // leaf of the module (the avalon files_personal precedent): the
    // personal surface is what a user lands on.
    {
      kind: "group",
      id: "personal_area",
      label_key: "blaise.nav.groups.personal_area",
      icon: "user-round",
      order: 5,
      children: [
        { id: "requests_personal", label_key: "blaise.nav.requests_personal", href: "/blaise/requests", icon: "file-down", order: 10, default: true },
      ],
    },
    // Cosmetic-only authoring: structure is DERIVED from the entity
    // declarations (placement/leaf/routes) — this leaf merges by href.
    { id: "document_templates", label_key: "blaise.document_templates.nav", href: templatesPaths.list, icon: "file-text", order: 20 },
  ],
  routes: [
    // kind:list host-rendered — zero components in the brick, the host
    // renders the entity-list archetype from the generation_log meta.
    { route: "/blaise/requests", kind: "list", entity: "generation_log", label_key: "blaise.nav.requests_personal" },
  ],
};
