/**
 * The storage module's nav self-declaration — persisted verbatim into
 * service_registry.endpoints.nav at registration.
 *
 * Route paths are DERIVED via `entityPaths`, never literals. part_of
 * 'system' ⇒ access namespace access.system.storage. Every leaf access key
 * derives from its route; item access is never declarable.
 *
 * S4.2 scope: admin governance surfaces only — namespaces, objects (the
 * explorer is a later slice), quarantine cases, public assets, notification
 * rules, s3 credentials. All pages are host-rendered archetypes
 * (list/create/detail — no module-owned components yet).
 */
import { entityPaths, type ModuleNavDeclaration } from "@primebrick/sdk";

const objectsPaths = entityPaths("/system/storage", "objects");
const namespacesPaths = entityPaths("/system/storage", "namespaces");
const quarantinePaths = entityPaths("/system/storage", "quarantine_cases");
const assetsPaths = entityPaths("/system/storage", "public_assets");
const rulesPaths = entityPaths("/system/storage", "notification_rules");
const credentialsPaths = entityPaths("/system/storage", "s3_credentials");

export const STORAGE_NAV: ModuleNavDeclaration = {
  route_prefixes: ["/system/storage"],
  access: "access.system.storage",
  nav: [
    { id: "objects", label_key: "storage.nav.objects", href: objectsPaths.list, icon: "file-box", order: 10, default: true },
    { id: "namespaces", label_key: "storage.nav.namespaces", href: namespacesPaths.list, icon: "hard-drive", order: 20 },
    { id: "quarantine_cases", label_key: "storage.nav.quarantine_cases", href: quarantinePaths.list, icon: "shield-alert", order: 30 },
    { id: "public_assets", label_key: "storage.nav.public_assets", href: assetsPaths.list, icon: "globe", order: 40 },
    { id: "notification_rules", label_key: "storage.nav.notification_rules", href: rulesPaths.list, icon: "bell", order: 50 },
    { id: "s3_credentials", label_key: "storage.nav.s3_credentials", href: credentialsPaths.list, icon: "key-round", order: 60 },
  ],
  routes: [
    { route: objectsPaths.list, kind: "list", entity: "object", label_key: "storage.nav.objects" },
    { route: objectsPaths.create, kind: "create", entity: "object", label_key: "storage.entities.object.singular" },
    { route: objectsPaths.detail, kind: "detail", entity: "object", label_key: "storage.entities.object.singular" },
    { route: namespacesPaths.list, kind: "list", entity: "namespace", label_key: "storage.nav.namespaces" },
    { route: namespacesPaths.create, kind: "create", entity: "namespace", label_key: "storage.entities.namespace.singular" },
    { route: namespacesPaths.detail, kind: "detail", entity: "namespace", label_key: "storage.entities.namespace.singular" },
    { route: quarantinePaths.list, kind: "list", entity: "quarantine_case", label_key: "storage.nav.quarantine_cases" },
    { route: quarantinePaths.create, kind: "create", entity: "quarantine_case", label_key: "storage.entities.quarantine_case.singular" },
    { route: quarantinePaths.detail, kind: "detail", entity: "quarantine_case", label_key: "storage.entities.quarantine_case.singular" },
    { route: assetsPaths.list, kind: "list", entity: "public_asset", label_key: "storage.nav.public_assets" },
    { route: assetsPaths.create, kind: "create", entity: "public_asset", label_key: "storage.entities.public_asset.singular" },
    { route: assetsPaths.detail, kind: "detail", entity: "public_asset", label_key: "storage.entities.public_asset.singular" },
    { route: rulesPaths.list, kind: "list", entity: "notification_rule", label_key: "storage.nav.notification_rules" },
    { route: rulesPaths.create, kind: "create", entity: "notification_rule", label_key: "storage.entities.notification_rule.singular" },
    { route: rulesPaths.detail, kind: "detail", entity: "notification_rule", label_key: "storage.entities.notification_rule.singular" },
    { route: credentialsPaths.list, kind: "list", entity: "s3_credential", label_key: "storage.nav.s3_credentials" },
    { route: credentialsPaths.create, kind: "create", entity: "s3_credential", label_key: "storage.entities.s3_credential.singular" },
    { route: credentialsPaths.detail, kind: "detail", entity: "s3_credential", label_key: "storage.entities.s3_credential.singular" },
  ],
};
