/**
 * ModuleDiscoveryService — THE module discovery projection.
 *
 * One endpoint, one payload: `GET /api/v1/modules` emits, per enabled
 * service, the registry identity fields PLUS the module's resolved nav
 * declaration (`nav`, `routes`, `sheets`) — everything the FE shell needs
 * (launcher columns, sidebar, breadcrumb, create-CTA census) in a single
 * access-filtered document. `/modules/:code/meta` and the
 * `/system/routes` census used to expose slices of the same source; both
 * are retired — the FE derives them from this payload.
 *
 * Access filtering is SERVER-SIDE and deny-first — the access axis
 * (`access.{app}.{module}.{leaf}`) shares the role_mappings permission
 * pipeline with entity RBAC but answers a different question: "does this
 * page exist for this user". Access keys are never declared by hand — the
 * module declaration carries its NAMESPACE (`endpoints.nav.access`, e.g.
 * `access.system.chancellor`) and every leaf key is DERIVED from the owning
 * route (`/system/chancellor/triggers` ⇒ `access.system.chancellor.triggers`; `create` and
 * `[param]` subroutes collapse into their leaf; sheets key on
 * `access.{ns}.{name}`).
 *
 * Coverage is exact-or-wildcard only — a bare namespace grant
 * (`access.system.chancellor`) covers nothing; `access.system.chancellor.*` covers the
 * whole module, `access.system.*` the whole app. `is_admin` implies
 * NOTHING on this axis — access grants are always explicit role grants.
 *
 * Module visibility is DERIVED, never a gate: the module exists for a
 * user iff at least one nav link, route or sheet survives the filter.
 * Modules with no nav declaration pass through unfiltered (a service
 * with no FE surface is still a registry row).
 */

import {
  accessLeafKey,
  accessSheetKey,
  filterNavTree,
  isAccessGranted,
  isNavGroup,
  keyNamespaceOf,
  type I18nDict,
  type ModuleNavLink,
  type ModuleNavNode,
} from "@primebrick/sdk";

import { DEFAULT_PAGE_ICON, defaultRouteIcon } from "@primebrick/sdk";
import { owningRoutePrefix, resolveModuleNavMeta } from "../module-nav-meta.js";
import type {
  ModuleCallablesDecl,
  ModuleEventsDecl,
  ModuleSheetDecl,
  PageRouteDeclaration,
} from "../module-nav-types.js";
import { ServiceRegistryService } from "./service-registry.service.js";
import { TranslationsService } from "./translations.service.js";
import { ownLaneSuffix } from "../lane-identity.js";

export interface DiscoveryUser {
  permissions?: Set<string> | string[];
}

export interface DiscoveredModule {
  id: string;
  name: string;
  enabled: boolean;
  icon?: string | null;
  part_of: string;
  route_prefixes?: string[];
  is_reserved?: boolean;
  is_default?: boolean;
  label_key?: string | null;
  /**
   * `false` = the module declares FE surface but ZERO of its leaves are
   * accessible to this user — kept in the payload ONLY so the launcher
   * can render it disabled under the reveal switch. Absent/true =
   * navigable (≥1 leaf survived). Headless services carry no flag.
   */
  accessible?: boolean;
  nav?: ModuleNavNode[];
  /**
   * Parallel RECURSIVE forest of the nav items the access filter dropped
   * (2026-12 contract wave, parent B4): each denied leaf keeps the minimum
   * ancestor group shells reconstructing its real path — never a flat
   * append-only list. Hidden shells are hrefless structure; the FE merges
   * the forests only under the reveal switch, hidden leaves stay disabled.
   * Never a navigation source: `nav` remains the only access-filtered
   * document consumers may act on.
   */
  nav_hidden?: ModuleNavNode[];
  routes?: PageRouteDeclaration[];
  /** Remote sheet panels declared by the module — access-filtered like routes. */
  sheets?: ModuleSheetDecl[];
  /**
   * The translations module serving this module's runtime dict
   * (`/api/v1/system/translations/<module>/<lang>`). Absent = self (the
   * module id IS its translations module). Sibling modules (`<code>-<id>`)
   * are virtual — their keys live in the DECLARING service's schema — so
   * they carry the owner's code here (same shape as the reserved
   * `settings` module whose dict lives in `system.translations`).
   */
  translations_module?: string;
  /**
   * The module's emitted-event vocabulary (`endpoints.events.emits`) —
   * module metadata, NOT an access surface: served verbatim like
   * `route_prefixes`. Subject pickers (job rules, triggers) resolve their
   * options from the union across modules.
   */
  events?: ModuleEventsDecl;
  /**
   * The module's callable destinations (`endpoints.callables.callables`)
   * — governed LISTEN subjects auto-collected from route declarations
   * carrying `payload_schema`. Served verbatim like `events`: a rule's
   * target picker resolves options AND request contracts from the union.
   */
  callables?: ModuleCallablesDecl;
  /**
   * Entity names this service owns (`endpoints.entities` — the same
   * declarations that produce its `/entities/*` routes). The FE resolves
   * entity→service from this document: ref-sheet drill-through and the
   * `/svc/<code>` api prefix are derived here, never hand-mapped.
   * Served verbatim like `events`/`callables`.
   */
  entities?: string[];
}

/**
 * The recursive access filter — a thin composition over the core nav-tree
 * algebra (2026-12 contract wave, parent B4): groups are hrefless structure
 * and survive while at least one visible descendant leaf exists; denied
 * leaves reconstruct in the parallel hidden forest with their ancestor
 * shells. The ONLY leaf predicate is the derived access key — leaves whose
 * key is underivable (no owning prefix) are open by the enrollment-validated
 * contract. The legacy href-assuming walker is retired: it crashed live on
 * the first recursive census (`undefined.startsWith`).
 */
function filterNavForest(
  nodes: ModuleNavNode[],
  perms: readonly string[] | Set<string>,
  keyOf: (path: string) => string | undefined,
): { visible: ModuleNavNode[]; hidden: ModuleNavNode[] } {
  return filterNavTree(nodes, (leaf) => {
    const key = keyOf(leaf.href);
    return key === undefined || isAccessGranted(perms, key);
  });
}

/**
 * Icon materialization — `icon` is OPTIONAL in the declaration: a dev
 * authors one only to override the convention. Emission fills nulls from
 * the kind map ({@link defaultRouteIcon}): dict→table-dictionary, list→table-2,
 * forms→text-cursor-input, everything else→file-box. An authored `icon`
 * always wins — this never overrides.
 */
function materializeRouteIcons(
  routes: PageRouteDeclaration[] | undefined,
): PageRouteDeclaration[] | undefined {
  return routes?.map((r) => ({
    ...r,
    icon: r.icon ?? defaultRouteIcon(r.kind),
  }));
}

/**
 * Nav leaves resolve to the icon of the route they point at (the SAME
 * declaration's route census) — a leaf whose href owns no decl falls back
 * to `file-box`. A leaf with children can STILL be a page: the auto-wired
 * create leaf nests under its list leaf, so the list leaf is both parent
 * and href-bound page — skipping parents here stripped every list icon
 * the moment create leaves appeared (regression surfaced 2026-11-27).
 * Only genuinely href-less containers keep whatever icon they declared.
 */
function materializeNavIcons(
  nodes: ModuleNavNode[],
  iconByHref: ReadonlyMap<string, string>,
  depth = 0,
): ModuleNavNode[] {
  return nodes.map((n) => {
    if (isNavGroup(n)) {
      // Groups are hrefless structure — authored icons always win. At the
      // module-tree root (the launcher's second visual level) an unadorned
      // group materializes the structural `box` convention at emission;
      // deeper groups stay absent unless the module authors one.
      const children = materializeNavIcons(n.children, iconByHref, depth + 1);
      if (depth === 0 && !n.icon) return { ...n, icon: "box", children };
      return { ...n, children };
    }
    return {
      ...n,
      icon: n.icon ?? iconByHref.get(n.href) ?? DEFAULT_PAGE_ICON,
    };
  });
}

/**
 * Collect every `label_key` declared by a module's nav meta — nav links
 * (recursive, pre-filter so `nav_hidden` reveal entries resolve too),
 * routes and sheets. The module's own `label_key` is collected by the
 * caller.
 */
function collectLabelKeys(
  meta: { nav?: ModuleNavNode[]; routes?: PageRouteDeclaration[]; sheets?: ModuleSheetDecl[] } | null | undefined,
  keys: Set<string>,
): void {
  const walk = (nodes?: ModuleNavNode[]) => {
    for (const n of nodes ?? []) {
      if (n.label_key) keys.add(n.label_key);
      if (isNavGroup(n)) walk(n.children);
    }
  };
  walk(meta?.nav);
  for (const r of meta?.routes ?? []) if (r.label_key) keys.add(r.label_key);
  for (const s of meta?.sheets ?? []) if (s.label_key) keys.add(s.label_key);
}

export class ModuleDiscoveryService {
  /**
   * The access-filtered discovery document for one authenticated user.
   * `perms` is the role-expanded permission set (same set RBAC uses) —
   * access grants live inside it like any other permission string.
   *
   * `labels` is the flat key→value graph for every `label_key` the
   * payload declares, resolved for `lang` from the owning translations
   * schemas — the FE merges it into the SAME dict store `$t` reads, so
   * nav labels resolve deterministically before any module dictionary
   * is route-loaded. A scope that fails to resolve contributes nothing:
   * its keys echo raw, which is the designed missing-translation
   * visibility channel.
   */
  async list(
    user?: DiscoveryUser,
    lang = "en-GB",
    pin?: string,
  ): Promise<{ modules: DiscoveredModule[]; labels: Record<string, string> }> {
    const perms = user?.permissions ?? new Set<string>();

    // ONE module per service code, published only by LIVE instances
    // (user-visible coherence, E5 2026-12-28): the registry holds one row
    // per instance, so a replicated service would otherwise emit its module
    // once per replica — and a dead row would keep publishing its stale
    // declarations forever. Same liveness vocabulary the internal routes
    // already use: `online` instances plus `is_reserved` static rows.
    // In production replicas are identical, so any online row yields the
    // same declaration; in the dev fabric heterogeneous instances coexist,
    // and the lane client's `x-pb-instance-pin` selects WHICH instance's
    // declaration wins for its code — the exact semantic E4 already gives
    // `/svc` traffic. Unpinned callers get a deterministic pick
    // (instance_id order) — arbitrary across divergent dev instances by
    // construction, but stable, and never a dead row.
    const rows = (await new ServiceRegistryService().findAll()).filter(
      (s) => s.is_enabled && (s.status === "online" || s.is_reserved === true),
    );
    const byCode = new Map<string, typeof rows>();
    for (const row of rows) {
      const group = byCode.get(row.code) ?? [];
      group.push(row);
      byCode.set(row.code, group);
    }
    const services = [...byCode.values()].map((group) => {
      const sorted = [...group].sort((a, b) =>
        String(a.instance_id ?? "").localeCompare(String(b.instance_id ?? "")),
      );
      // multi-value pin (comma-separated): a lane may run several brick
      // instances — any of them wins for ITS code; one header carries all.
      const pins = pin !== undefined ? new Set(pin.split(",").map((v) => v.trim()).filter(Boolean)) : undefined;
      const pinned = pins !== undefined ? sorted.find((row) => row.instance_id !== undefined && row.instance_id !== null && pins.has(row.instance_id)) : undefined;
      // Lane coherence (prime-hosting-edge ratified design — same semantics
      // as the /svc pool selection in proxy-service): an unpinned lane-born
      // gateway publishes the declaration of ITS lane's replica for each
      // code — the browser of a lane must never round-robin into the fleet's
      // older navdoc. The explicit pin stays the stronger signal; a lane
      // without a replica of that code degrades to the deterministic pick,
      // and fleet gateways (no lane suffix) never narrow — production shape
      // unchanged by construction.
      const lane = ownLaneSuffix();
      const laneRow =
        lane !== null
          ? sorted.find((row) => typeof row.instance_id === "string" && row.instance_id.endsWith(`-${lane}`))
          : undefined;
      return pinned ?? laneRow ?? sorted[0];
    });

    const modules: DiscoveredModule[] = [];
    const labelKeys = new Set<string>();
    // Entity display-name construction (user-ratified 2027-01-02): the
    // `<ns>.<table>.nav` seed is an OVERRIDE slot, never the default
    // carrier — when it does not resolve, the label is composed by
    // construction per language: a dict leaf is the bare entity plural,
    // a list leaf is `{list_prefix} {plural}`. A seed whose value equals
    // the composition is illegal redundancy; a genuinely drifting seed
    // is valid authored and always wins.
    const entityLabelComps: { label_key: string; plural_key: string; kind: string }[] = [];
    for (const s of services) {
      const meta = resolveModuleNavMeta(s.code, s.endpoints, s.part_of);
      if (s.label_key) labelKeys.add(s.label_key);
      collectLabelKeys(meta, labelKeys);
      const prefixes = meta?.route_prefixes ?? [];
      const ns = meta?.access;

      // Derived leaf key of a route/href path — undefined when the path
      // owns no prefix (defensive: the enrollment validator R4-rejects
      // those, so undefined means "not derivable" = open).
      const keyOf = (path: string): string | undefined => {
        if (!ns) return undefined;
        const px = owningRoutePrefix(path, prefixes);
        return px ? accessLeafKey(ns, path.slice(px.length)) : undefined;
      };

      const filtered = meta?.nav
        ? filterNavForest(meta.nav, perms, keyOf)
        : undefined;
      const navFiltered = filtered?.visible;
      const hidden = filtered?.hidden ?? [];
      const routes = materializeRouteIcons(
        meta?.routes?.filter((r) => {
          const key = keyOf(r.route);
          return key === undefined || isAccessGranted(perms, key);
        }),
      );
      // Leaf icons resolve through the module's DECLARED route census —
      // the icon is declaration metadata, not access-filtered surface: a
      // leaf hidden by grants still carries its route's kind icon.
      const iconByHref = new Map(
        (materializeRouteIcons(meta?.routes) ?? []).map((r) => [
          r.route,
          r.icon ?? DEFAULT_PAGE_ICON,
        ]),
      );
      const nav = navFiltered
        ? materializeNavIcons(navFiltered, iconByHref)
        : undefined;
      const navHidden = materializeNavIcons(hidden, iconByHref);
      // Composition inputs come from the DECLARED census, never the
      // access-filtered one — a label is metadata, not surface.
      const tns = s.code === "api" ? "system" : s.code.toLowerCase();
      for (const r of meta?.routes ?? []) {
        if ((r.kind === "list" || r.kind === "dict") && r.entity && r.label_key) {
          entityLabelComps.push({
            label_key: r.label_key,
            plural_key: `${tns}.entities.${r.entity}.plural`,
            kind: r.kind,
          });
          labelKeys.add(`${tns}.entities.${r.entity}.plural`);
          if (r.kind === "list") labelKeys.add("app.nav.list_prefix");
        }
      }
      const sheets = meta?.sheets?.filter((sh) =>
        isAccessGranted(perms, accessSheetKey(ns ?? "", s.code, sh.key)),
      );

      // Derived visibility: a declared module exists for this user iff at
      // least one leaf survived. Decl-less services pass through — they
      // carry no FE surface to filter.
      const hasSurface =
        (nav?.length ?? 0) + (routes?.length ?? 0) + (sheets?.length ?? 0) > 0;

      modules.push({
        id: s.code.toLowerCase(),
        name: s.name || s.code,
        enabled: s.is_enabled,
        icon: s.icon,
        part_of: s.part_of,
        route_prefixes: meta?.route_prefixes,
        is_reserved: s.is_reserved,
        is_default: s.is_default,
        label_key: s.label_key,
        // The gateway row (`code='api'`) owns no translations schema — its
        // i18n surface (`system.api.title`, `system.entities.*` emit
        // labels) lives in the platform `system` dict. Same contract as
        // siblings: the census declares the dict owner or dict fetches
        // 404 on a code that owns no schema.
        ...(s.code === "api" ? { translations_module: "system" } : {}),
        ...(meta && !hasSurface ? { accessible: false as const } : {}),
        nav,
        nav_hidden: navHidden.length > 0 ? navHidden : undefined,
        routes,
        sheets,
        // Module-domain event vocabulary — verbatim from the registry row
        // (enrollment already validated the shape), never access-filtered.
        events: s.endpoints?.["events"] as ModuleEventsDecl | undefined,
        // Callable destinations — same verbatim contract as `events`.
        callables: s.endpoints?.["callables"] as ModuleCallablesDecl | undefined,
        // Owned entity names — same verbatim contract: enrollment
        // validated the shape (array of api names).
        entities: s.endpoints?.["entities"] as string[] | undefined,
      });

      // Legacy `endpoints.nav.siblings` blocks are RETIRED (2026-12 contract
      // wave, parent B4): settings lives inside the owner module's recursive
      // tree — `<code>-settings` is never emitted as a user-facing module,
      // and the sibling translation special-casing dies with it. Registry
      // rows still carrying the key are pre-wave artifacts; re-registration
      // refreshes endpoints.nav with the recursive shape.
    }
    const labels = await this.resolveLabels(labelKeys, lang);
    for (const comp of entityLabelComps) {
      const plural = labels[comp.plural_key];
      const prefix = labels["app.nav.list_prefix"];
      const composed =
        plural === undefined
          ? undefined
          : comp.kind === "dict"
            ? plural
            : prefix === undefined
              ? undefined
              : `${prefix} ${plural}`;
      // Enforcement (user-ratified 2027-01-02): a seed equal to the composed
      // default is ILLEGAL redundancy — it must be deleted, never carried.
      // The mismatch surfaces here because this pass is the one place where
      // both halves are already in hand; deletion migrations stay the fix.
      if (composed !== undefined && labels[comp.label_key] === composed) {
        console.error(
          `[nav-labels] ILLEGAL redundant seed ${comp.label_key}: value equals the composed default — delete the seed, the construction owns it`,
        );
        continue;
      }
      if (labels[comp.label_key] !== undefined) continue;
      if (composed === undefined) continue;
      labels[comp.label_key] = composed;
    }
    return { modules, labels };
  }

  /**
   * Resolve the declared label keys against the owning translations
   * schemas — one dict fetch per distinct key namespace (`ai.*` → the
   * `ai` service schema, `app.*`/`system.*` → the BE-owned dicts),
   * Redis/ETag-cached inside TranslationsService. Per-scope failures are
   * contained: an unresolvable scope's keys stay absent from the map and
   * the FE echoes them raw — the same visible signal as any missing
   * translation, never a census-wide 500.
   */
  private async resolveLabels(
    keys: ReadonlySet<string>,
    lang: string,
  ): Promise<Record<string, string>> {
    const translations = new TranslationsService();
    const dicts = new Map<string, I18nDict | null>();
    const labels: Record<string, string> = {};
    for (const key of keys) {
      const scope = keyNamespaceOf(key);
      if (!scope) continue;
      if (!dicts.has(scope)) {
        try {
          dicts.set(scope, (await translations.getI18nDict(scope, lang)).data);
        } catch {
          dicts.set(scope, null);
        }
      }
      const value = dicts.get(scope)?.[key];
      if (value !== undefined) labels[key] = value;
    }
    return labels;
  }
}
