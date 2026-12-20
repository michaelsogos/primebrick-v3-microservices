/**
 * The avalon module's nav self-declaration — persisted verbatim into
 * service_registry.endpoints.nav at registration.
 *
 * Route paths are DERIVED via entityPaths, never literals. part_of self-rooted
 * ⇒ access namespace access.system.avalon. Every leaf access key derives
 * from its route; item access is never declarable.
 *
 * S4.2 scope: admin governance surfaces — namespaces, objects, quarantine
 * cases, public assets, notification rules, s3 credentials. Lists are the
 * host-rendered EntityTablePage archetype; create/detail are the host
 * entity_form archetype — the form auto-generates from the entity meta,
 * page_props.form supplies the ordered field placement (never column
 * semantics — those live in the meta). NO component_url anywhere: every
 * page is host-rendered.
 */
import { entityPaths, type ModuleNavDeclaration, type FormPageDecl } from "@primebrick/sdk";

const objectsPaths = entityPaths("/avalon", "objects");
const namespacesPaths = entityPaths("/avalon", "namespaces");
const quarantinePaths = entityPaths("/avalon", "quarantine_cases");
const assetsPaths = entityPaths("/avalon", "public_assets");
const rulesPaths = entityPaths("/avalon", "notification_rules");
const credentialsPaths = entityPaths("/avalon", "s3_credentials");
const vaultPaths = entityPaths("/avalon", "vault_entries");

const NAMESPACE_FORM: FormPageDecl = {
  fields: [{ key: "code" }, { key: "display_name" }, { key: "description" }, { key: "visibility" }, { key: "status" }, { key: "org_uuid" }, { key: "owning_module" }, { key: "default_retention_days" }, { key: "lifecycle_policy", default_value: "{}" }],
};

const OBJECT_FORM: FormPageDecl = {
  fields: [{ key: "key" }, { key: "namespace_uuid" }, { key: "visibility" }, { key: "org_uuid" }, { key: "owner_user_uuid" }, { key: "entity_table" }, { key: "entity_uuid" }],
};

const QUARANTINE_CASE_FORM: FormPageDecl = {
  fields: [{ key: "object_uuid" }, { key: "object_version_uuid" }, { key: "status" }, { key: "reason" }, { key: "engine" }, { key: "retention_until" }, { key: "resolution_notes" }],
};

const PUBLIC_ASSET_FORM: FormPageDecl = {
  fields: [{ key: "object_uuid" }, { key: "object_version_uuid" }, { key: "asset_key" }, { key: "public_path" }, { key: "sha256" }, { key: "status" }],
};

const NOTIFICATION_RULE_FORM: FormPageDecl = {
  fields: [{ key: "event_type" }, { key: "channel" }, { key: "target_email" }, { key: "target_user_uuid" }, { key: "org_uuid" }, { key: "namespace_uuid" }, { key: "perimeter" }, { key: "enabled" }, { key: "label" }],
};

/**
 * The credential CREATE form — issuance's step-1 journal: the admin authors
 * label/grants/scope/expiry, the server generates the pair. NEVER the
 * secret (born server-side, physically untypeable — there is no secret
 * placement because a hand-typed secret is the anti-pattern the flow
 * exists to kill), never access_key_id/status (server-generated facts).
 * The EDIT surface is the detail route's own placements — secret there is
 * the writeOnly writable-blank field (rotate-in-form), never prefilled.
 */
const S3_CREDENTIAL_CREATE_FORM: FormPageDecl = {
  fields: [{ key: "label" }, { key: "permissions" }, { key: "namespace_uuid" }, { key: "expires_at" }],
};

const S3_CREDENTIAL_DETAIL_FORM: FormPageDecl = {
  fields: [{ key: "label" }, { key: "access_key_id" }, { key: "secret_key_ciphertext" }, { key: "permissions" }, { key: "org_uuid" }, { key: "namespace_uuid" }, { key: "status" }, { key: "expires_at" }, { key: "status_reason" }],
};

/**
 * The vault WRITE form — birth and rotation are ONE operation (write IS
 * rotation, D-V3-1): the operator names scope+key and types the plaintext
 * into the `ciphertext` writable-blank (write-only field: never prefilled,
 * never echoed, never readable back — s3_credential rotate-in-form
 * precedent). `revision` is server-allocated, never authored. The form
 * posts the canonical {entity} envelope — the entity_op crud_action
 * declaration routes the save to write_vault_entry, never to naked CRUD
 * (which is physically unregistered).
 */
const VAULT_WRITE_FORM: FormPageDecl = {
  fields: [{ key: "scope" }, { key: "key" }, { key: "ciphertext" }],
};

/** The vault detail form — read-only revision metadata: WHO/WHEN is the
 *  lifecycle truth of a secret. ciphertext is deliberately absent: the
 *  detail surface must not even suggest the value exists as a readable
 *  field. Rotation is never an edit — it is a new write through the
 *  create surface. */
const VAULT_DETAIL_FORM: FormPageDecl = {
  fields: [{ key: "scope" }, { key: "key" }, { key: "revision" }, { key: "created_by" }, { key: "created_at" }],
};

export const AVALON_NAV: ModuleNavDeclaration = {
  route_prefixes: ["/avalon"],
  access: "access.avalon",
  // Sensible-groups taxonomy (user-ratified 2026-12-20, verbatim correction:
  // "impostazioni già è previsto per tutti i brick" — config surfaces ride
  // the STRUCTURAL settings group, never an authored one). Three authored
  // operational groups; every entity leaf is placed by its meta group_path
  // (derivation precedence 2), the carriers here contribute ONLY cosmetics
  // (label_key/icon/order/default) on the leaves they match by href. Ungov-
  // erned machine entities carry no cosmetics and derive straight into
  // diagnostics. s3_credentials/notification_rules/vault_entries have NO
  // carriers: their placement is the structural settings group, which can
  // never be authored — their canonical derived keys are seeded instead.
  nav: [
    {
      kind: "group",
      id: "personal_area",
      label_key: "avalon.nav.groups.personal_area",
      icon: "user-round",
      order: 10,
      children: [
        { id: "files_personal", label_key: "avalon.nav.files_personal", href: "/avalon/files/personal", icon: "folder-open", order: 10, default: true },
        { id: "vault_personal", label_key: "avalon.nav.vault_personal", href: "/avalon/vault/personal", icon: "key-round", order: 20 },
      ],
    },
    {
      kind: "group",
      id: "storage",
      label_key: "avalon.nav.groups.storage",
      icon: "hard-drive",
      order: 20,
      children: [
        { id: "objects", label_key: "avalon.nav.objects", href: objectsPaths.list, icon: "file-box", order: 10 },
        { id: "namespaces", label_key: "avalon.nav.namespaces", href: namespacesPaths.list, icon: "hard-drive", order: 20 },
        { id: "quarantine_cases", label_key: "avalon.nav.quarantine_cases", href: quarantinePaths.list, icon: "shield-exclamation-point", order: 30 },
        { id: "public_assets", label_key: "avalon.nav.public_assets", href: assetsPaths.list, icon: "globe", order: 40 },
      ],
    },
    // Filled entirely by the derivation (meta group_path on the machine
    // entities) — the crm empty-group precedent: structure authored here,
    // content owned by the entities themselves.
    { kind: "group", id: "diagnostics", label_key: "avalon.nav.groups.diagnostics", icon: "stethoscope", order: 30, children: [] },
  ],
  routes: [
    { route: objectsPaths.list, kind: "list", entity: "object", label_key: "avalon.nav.objects" },
    { route: objectsPaths.create, kind: "create", entity: "object", label_key: "avalon.entities.object.singular", page_props: { form: OBJECT_FORM } },
    { route: objectsPaths.detail, kind: "detail", entity: "object", label_key: "avalon.entities.object.singular", page_props: { form: OBJECT_FORM } },
    { route: namespacesPaths.list, kind: "list", entity: "namespace", label_key: "avalon.nav.namespaces" },
    { route: namespacesPaths.create, kind: "create", entity: "namespace", label_key: "avalon.entities.namespace.singular", page_props: { form: NAMESPACE_FORM } },
    { route: namespacesPaths.detail, kind: "detail", entity: "namespace", label_key: "avalon.entities.namespace.singular", page_props: { form: NAMESPACE_FORM } },
    { route: quarantinePaths.list, kind: "list", entity: "quarantine_case", label_key: "avalon.nav.quarantine_cases" },
    { route: quarantinePaths.create, kind: "create", entity: "quarantine_case", label_key: "avalon.entities.quarantine_case.singular", page_props: { form: QUARANTINE_CASE_FORM } },
    { route: quarantinePaths.detail, kind: "detail", entity: "quarantine_case", label_key: "avalon.entities.quarantine_case.singular", page_props: { form: QUARANTINE_CASE_FORM } },
    { route: assetsPaths.list, kind: "list", entity: "public_asset", label_key: "avalon.nav.public_assets" },
    { route: assetsPaths.create, kind: "create", entity: "public_asset", label_key: "avalon.entities.public_asset.singular", page_props: { form: PUBLIC_ASSET_FORM } },
    { route: assetsPaths.detail, kind: "detail", entity: "public_asset", label_key: "avalon.entities.public_asset.singular", page_props: { form: PUBLIC_ASSET_FORM } },
    { route: rulesPaths.list, kind: "list", entity: "notification_rule", label_key: "avalon.nav.notification_rules" },
    { route: rulesPaths.create, kind: "create", entity: "notification_rule", label_key: "avalon.entities.notification_rule.singular", page_props: { form: NOTIFICATION_RULE_FORM } },
    { route: rulesPaths.detail, kind: "detail", entity: "notification_rule", label_key: "avalon.entities.notification_rule.singular", page_props: { form: NOTIFICATION_RULE_FORM } },
    { route: credentialsPaths.list, kind: "list", entity: "s3_credential", label_key: "avalon.nav.s3_credentials" },
    // The issuance journal is a sheet iteration (user-ratified): the create
    // CTA opens the SAME archetype form in the host sheet surface — the
    // route keeps working when visited directly, the hint steers CTAs.
    // Step 2 rides `create.single`'s `result_sheet` action declaration:
    // after the save lands, the SAME sheet's content swaps to the remote
    // display-once panel carrying the secret (recovery-codes pattern).
    { route: credentialsPaths.create, kind: "create", entity: "s3_credential", label_key: "avalon.entities.s3_credential.singular", presentation: "sheet", page_props: { form: S3_CREDENTIAL_CREATE_FORM } },
    { route: credentialsPaths.detail, kind: "detail", entity: "s3_credential", label_key: "avalon.entities.s3_credential.singular", page_props: { form: S3_CREDENTIAL_DETAIL_FORM } },
    // The vault explorer (user-ratified placement 2026-12-17: storage owns
    // the vault dict page alongside the private/public file explorers).
    { route: vaultPaths.list, kind: "list", entity: "vault_entry", label_key: "avalon.nav.vault_entries" },
    { route: vaultPaths.create, kind: "create", entity: "vault_entry", label_key: "avalon.entities.vault_entry.write", presentation: "sheet", page_props: { form: VAULT_WRITE_FORM } },
    { route: vaultPaths.detail, kind: "detail", entity: "vault_entry", label_key: "avalon.entities.vault_entry.singular", page_props: { form: VAULT_DETAIL_FORM } },
    // The zero-knowledge USER vault (feature-user-vault-zeroknowledge lane,
    // migration 2026-12-19) — the personal secrets product for every person.
    // Remote chunk inside avalon/fe; crypto entirely browser-side, the server
    // stores and serves opaque ciphertext only. NEVER confuse with the
    // operative vault_entries above (platform machine secrets — object-storage
    // lane perimeter; the two worlds never mix, INTERLOCK binding).
    { route: "/avalon/vault/personal", kind: "page", label_key: "avalon.nav.vault_personal", component_url: "/svc/avalon/api/v1/module-assets/vault-pages.js", component_format: "esm-mount" },
    // The personal files explorer (feature-drive-file-explorer lane) — the FIRST
    // kind:"explorer" host-rendered archetype consumer: zero component_url, zero
    // fe parts in avalon (the ratified dream). The host renders tree+listing from
    // primebrick-v3-ui components; avalon serves only the files_* RPC contract.
    { route: "/avalon/files/personal", kind: "explorer", label_key: "avalon.nav.files_personal", page_props: { explorer: { scope: "personal" } } },
  ],
  sheets: [
    {
      // The display-once credential reveal — mounted after a successful
      // issuance/rotation through the `result_sheet` action channel.
      // Content composes existing @primebrick/ui components only (vendor
      // plane enforced at chunk build): value + copy + recovery warning.
      key: "avalon.credential_secret",
      component_url: "/svc/avalon/api/v1/module-assets/storage-sheets.js",
      component_format: "esm-mount",
    },
  ],
};
