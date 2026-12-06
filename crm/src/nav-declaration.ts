/**
 * The crm module's nav self-declaration — persisted verbatim into
 * service_registry.endpoints.nav at registration.
 *
 * Route paths are DERIVED via `entityPaths`, never literals: that helper is
 * the single constructor of the `/{list}` / `/{list}/create` /
 * `/{list}/[param]` shape, and the shared `validateNavDeclaration` (enforced
 * at enrollment AND by src/__tests__/nav-declaration.test.ts) rejects
 * hand-written divergence — singular list leaves, `/new` creates, nav links
 * resolving to no declared route.
 *
 * `part_of === code` ⇒ the namespace collapses: access namespace
 * `access.crm` — `accessNamespace(code, partOf)` derives it and the
 * enrollment validator requires the declaration to carry it. Every
 * leaf's access key is DERIVED from its route (`/crm/customers` ⇒
 * `access.crm.customers`); the module is visible iff at least one leaf
 * key is covered by the user's grants — `access.crm.*` for the whole
 * module, an exact leaf key for a single page. No grant is admin-
 * inherited: crm visibility always requires an explicit assignment.
 * `default: true` flags the leaf GOTO(module) lands on.
 */
import { entityPaths, type ModuleNavDeclaration } from "@primebrick/sdk";

const customersPaths = entityPaths("/crm", "customers");

/**
 * Entity nav is DERIVED, never hand-written — `deriveEntityNav` (sdk,
 * wired inside `createMicroservice`) reads the SAME entity declarations
 * that serve the routes and emits list+create leaves and routes for every
 * standard entity, dict leaves under settings, nothing for bridges.
 * Derivation is TOTAL: authored leaves are COSMETIC override carriers
 * only (icon, default, order) — they merge onto the derived leaf by href
 * and never suppress anything, never change a route or a page kind.
 */
export const CRM_NAV: ModuleNavDeclaration = {
  route_prefixes: ["/crm"],
  access: "access.crm",
  // The authored operational groups — RECURSIVE virtual containers
  // (2026-12 contract wave, parent A2): groups are hrefless structure,
  // they open cascade columns in the launcher popover and never navigate.
  // Unassigned standard operational leaves default into
  // `customer_management`; contacts/addresses declare their own placement
  // through `EntityMeta.navigation.group_path` — the derivation merges,
  // nothing post-processes.
  default_operational_group: "customer_management",
  nav: [
    {
      kind: "group",
      id: "customer_management",
      label_key: "crm.nav.groups.customer_management",
      icon: "users-round",
      order: 1,
      children: [
        // The cosmetic leaf overrides — COSMETICS ONLY (user-ratified
        // 2026-11-27): the derivation owns id/href/sidebar semantics and
        // merges icon/label/order/default onto the derived leaf by href.
        // They never suppress anything, never change a route or page kind.
        { id: "customers", label_key: "crm.customers.nav", href: customersPaths.list, icon: "users-round", default: true, order: 1 },
        { id: "customers-create", label_key: "crm.customers.nav.create", href: customersPaths.create, icon: "user-round" },
      ],
    },
    { kind: "group", id: "contact_management", label_key: "crm.nav.groups.contact_management", order: 2, children: [] },
    { kind: "group", id: "address_management", label_key: "crm.nav.groups.address_management", order: 3, children: [] },
  ],
  // NO authored routes — derivation is total (user-ratified 2026-11-27):
  // list + create routes are derived standard surfaces like every other
  // entity. This file carries ONLY the structural groups and the cosmetic
  // leaf overrides the derivation can never guess.
};
