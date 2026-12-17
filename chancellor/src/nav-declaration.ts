/**
 * The job module's nav self-declaration — persisted verbatim into
 * service_registry.endpoints.nav at registration.
 *
 * Route paths are DERIVED via `entityPaths`, never literals: that helper is
 * the single constructor of the `/{list}` / `/{list}/create` /
 * `/{list}/[param]` shape, and the shared `validateNavDeclaration` (enforced
 * at enrollment AND by src/__tests__/nav-declaration.test.ts) rejects
 * hand-written divergence — singular list leaves, `/new` creates, nav links
 * resolving to no declared route.
 *
 * `part_of === 'system'` ⇒ access namespace `access.system.chancellor` —
 * `accessNamespace(code, partOf)` derives it and the enrollment validator
 * requires the declaration to carry it. Every leaf's access key is
 * DERIVED from its route (`/system/chancellor/job_triggers` ⇒ `access.system.chancellor.job_triggers`;
 * sheets `chancellor.<name>` ⇒ `access.system.chancellor.<name>`) — item `access` is
 * not declarable. The module is visible iff at least one leaf key is
 * covered by the user's grants (exact or `*` wildcard); `default: true`
 * flags the leaf GOTO(module) lands on.
 */
import { entityPaths, type ModuleNavDeclaration, type FormPageDecl } from "@primebrick/sdk";

const schedulesPaths = entityPaths("/system/chancellor", "job_schedules");
const triggersPaths = entityPaths("/system/chancellor", "job_triggers");
const runsPaths = entityPaths("/system/chancellor", "job_runs");

/**
 * The job_trigger form placement — shared verbatim by `create` and `detail`
 * (the update mode of the same `entity_form` archetype): one declaration,
 * two behaviors. Detail adds collaboration (the record exists); the
 * view/edit split is the host's pencil toggle, and non-writability is a
 * column fact (immutable/kind/managed) — never a placement flag.
 */
const TRIGGER_FORM: FormPageDecl = {
  fields: [
    // Config-entry anatomy: the static fields stack in column 1, the
    // dynamic builder owns column 2 from row 1 across the full static
    // block (its own JsonValueEditor closes at the bottom of the
    // dynamic part — "static left / dynamic right / JSON preview last").
    { key: "name" },
    { key: "event_subject" },
    { key: "target_subject" },
    { key: "run_as", default_value: "originator" },
    { key: "schedule_spec", default_value: "@every 5m" },
    { key: "filter" },
    { key: "payload_map", col: 2, row: 1, row_span: 7 },
  ],
  // Closed-vocab host rules: ≥1 of event_subject/schedule_spec; the
  // "originator" run_as requires an event source (the host also disables
  // that badge option live and coerces the default to "author" when no
  // source).
  // `payload_map_conformance` checks map entries against the selected
  // callable's emitted payload_schema — required destination fields
  // covered, `const` values conforming.
  validators: ["job_trigger_shape", "payload_map_conformance"],
};

export const JOB_NAV: ModuleNavDeclaration = {
  route_prefixes: ["/system/chancellor"],
  access: "access.system.chancellor",
  nav: [
    { id: "triggers", label_key: "chancellor.jobs.nav_triggers", href: triggersPaths.list, icon: "list-checks", default: true, order: 1 },
    { id: "schedules", label_key: "chancellor.jobs.nav", href: schedulesPaths.list, icon: "list-clock", order: 2 },
    { id: "runs", label_key: "chancellor.jobs.nav_runs", href: runsPaths.list, icon: "play", order: 3 },
  ],
  routes: [
    // Host-rendered EntityTablePage lists — the standard archetype,
    // delivered statically by the FE; the service declares ownership.
    { route: triggersPaths.list, kind: "list", entity: "job_trigger", label_key: "chancellor.jobs.nav_triggers" },
    { route: schedulesPaths.list, kind: "list", entity: "job_schedule", label_key: "chancellor.jobs.nav" },
    { route: runsPaths.list, kind: "list", entity: "job_run", label_key: "chancellor.jobs.nav_runs" },
    // The custom surface: trigger creation rides the host entity-form
    // archetype (kind:"create" + page_props.form). Manual schedule arming
    // was absorbed — a schedule-only trigger IS the declaration, so
    // `job_schedules` stays a pure armed-state registry (read + disarm).
    {
      route: triggersPaths.create,
      kind: "create",
      entity: "job_trigger",
      label_key: "chancellor.jobs.trigger_form.title",
      // NO component_url — the host entity-form archetype renders it: the
      // entity meta (GET …/entities/job_trigger/meta) supplies field types and
      // physical constraints; `page_props.form` supplies placement + policy.
      page_props: { form: TRIGGER_FORM },
    },
    {
      route: triggersPaths.detail,
      kind: "detail",
      entity: "job_trigger",
      label_key: "chancellor.jobs.trigger_form.title",
      // SAME form declaration as create — detail is the update mode of the
      // `entity_form` archetype (prefill + PUT + optimistic version), and
      // the only mode where collaboration mounts (the record exists).
      page_props: { form: TRIGGER_FORM },
    },
  ],
  // Remote sheet panels — engine is host-side, the mountSheet export of
  // jobs-page.js owns the content. Keyspace `<module>.<name>` — validated
  // at enrollment so services can never collide on an open-sheet address.
  sheets: [
    {
      key: "chancellor.runDetail",
      component_url: "/svc/chancellor/api/v1/module-assets/jobs-page.js",
      component_format: "esm-mount",
    },
  ],
};
