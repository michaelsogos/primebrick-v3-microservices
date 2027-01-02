/**
 * Entity metadata for the avalon catalog entities — returned by
 * GET /api/v1/entities/<entity>/meta. Pure data, no logic.
 * entities_ns "avalon": the module OWNS avalon.entities.* label keys
 * (seeded in avalon.translations by the module's own patches).
 */
import type { EntityMeta } from "@primebrick/sdk";
import { withColumnConstraints } from "@primebrick/dal-pg";
import {
  NamespaceEntity,
  ObjectEntity,
  ObjectVersionEntity,
  ObjectGrantEntity,
  AccessTicketEntity,
  ScanEventEntity,
  QuarantineCaseEntity,
  PublicAssetEntity,
  NotificationRuleEntity,
  S3CredentialEntity,
  MultipartUploadEntity,
  VaultEntryEntity,
} from "../../domain/entities/registry.js";

const UPDATED_DESC = { key: "updated_at", dir: "desc" as const };

const F_namespace = (c: string) => `avalon.entities.namespace.fields.${c}`;

export const namespaceMeta: EntityMeta = withColumnConstraints({
  entity: "namespace",
  translation_key: "namespace",
  entities_ns: "avalon",
  uid: "uuid",
  display_field: "display_name",
  columns: [
    { key: "code", label_key: F_namespace("code"), type: "text", order: 10 },
    { key: "display_name", label_key: F_namespace("display_name"), type: "text", order: 20 },
    { key: "visibility", label_key: F_namespace("visibility"), type: "text", order: 30 },
    { key: "status", label_key: F_namespace("status"), type: "text", order: 40 },
    { key: "org_uuid", label_key: F_namespace("org_uuid"), type: "uuid", order: 50 },
    { key: "lifecycle_policy", label_key: F_namespace("lifecycle_policy"), type: "text", format: "json", order: 60 },
  ],
  navigation: { group_path: ["storage"] },
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, NamespaceEntity);

const F_object = (c: string) => `avalon.entities.object.fields.${c}`;

export const objectMeta: EntityMeta = withColumnConstraints({
  entity: "object",
  translation_key: "object",
  entities_ns: "avalon",
  uid: "uuid",
  display_field: "key",
  columns: [
    { key: "key", label_key: F_object("key"), type: "text", order: 10 },
    { key: "namespace_uuid", label_key: F_object("namespace_uuid"), type: "uuid", order: 20 },
    { key: "visibility", label_key: F_object("visibility"), type: "text", order: 30 },
    { key: "entity_table", label_key: F_object("entity_table"), type: "text", order: 40 },
    { key: "metadata", label_key: F_object("metadata"), type: "text", format: "json", order: 50 },
  ],
  navigation: { group_path: ["storage"] },
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, ObjectEntity);

const F_object_version = (c: string) => `avalon.entities.object_version.fields.${c}`;

export const objectVersionMeta: EntityMeta = withColumnConstraints({
  entity: "object_version",
  translation_key: "object_version",
  entities_ns: "avalon",
  uid: "uuid",
  display_field: "sha256",
  columns: [
    { key: "object_uuid", label_key: F_object_version("object_uuid"), type: "uuid", order: 10 },
    { key: "version_seq", label_key: F_object_version("version_seq"), type: "integer", order: 20 },
    { key: "size_bytes", label_key: F_object_version("size_bytes"), type: "integer", order: 30 },
    { key: "sha256", label_key: F_object_version("sha256"), type: "text", order: 40 },
    { key: "mime", label_key: F_object_version("mime"), type: "text", order: 50 },
    { key: "scan_state", label_key: F_object_version("scan_state"), type: "text", order: 60 },
  ],
  navigation: { group_path: ["diagnostics"] },
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, ObjectVersionEntity);

const F_object_grant = (c: string) => `avalon.entities.object_grant.fields.${c}`;

export const objectGrantMeta: EntityMeta = withColumnConstraints({
  entity: "object_grant",
  translation_key: "object_grant",
  entities_ns: "avalon",
  uid: "uuid",
  display_field: "grantee_id",
  columns: [
    { key: "object_uuid", label_key: F_object_grant("object_uuid"), type: "uuid", order: 10 },
    { key: "grantee_type", label_key: F_object_grant("grantee_type"), type: "text", order: 20 },
    { key: "grantee_id", label_key: F_object_grant("grantee_id"), type: "text", order: 30 },
    { key: "rights", label_key: F_object_grant("rights"), type: "array", order: 40 },
  ],
  navigation: { group_path: ["diagnostics"] },
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, ObjectGrantEntity);

const F_access_ticket = (c: string) => `avalon.entities.access_ticket.fields.${c}`;

export const accessTicketMeta: EntityMeta = withColumnConstraints({
  entity: "access_ticket",
  translation_key: "access_ticket",
  entities_ns: "avalon",
  uid: "uuid",
  display_field: "operation",
  columns: [
    { key: "operation", label_key: F_access_ticket("operation"), type: "text", order: 10 },
    { key: "use_count", label_key: F_access_ticket("use_count"), type: "integer", order: 20 },
    { key: "max_uses", label_key: F_access_ticket("max_uses"), type: "integer", order: 30 },
    { key: "expires_at", label_key: F_access_ticket("expires_at"), type: "datetime", order: 40 },
    { key: "consumed_at", label_key: F_access_ticket("consumed_at"), type: "datetime", order: 50 },
  ],
  navigation: { group_path: ["diagnostics"] },
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, AccessTicketEntity);

const F_scan_event = (c: string) => `avalon.entities.scan_event.fields.${c}`;

export const scanEventMeta: EntityMeta = withColumnConstraints({
  entity: "scan_event",
  translation_key: "scan_event",
  entities_ns: "avalon",
  uid: "uuid",
  display_field: "engine",
  columns: [
    { key: "object_version_uuid", label_key: F_scan_event("object_version_uuid"), type: "uuid", order: 10 },
    { key: "layer", label_key: F_scan_event("layer"), type: "text", order: 20 },
    { key: "result", label_key: F_scan_event("result"), type: "text", order: 30 },
    { key: "engine", label_key: F_scan_event("engine"), type: "text", order: 40 },
  ],
  navigation: { group_path: ["diagnostics"] },
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, ScanEventEntity);

const F_quarantine_case = (c: string) => `avalon.entities.quarantine_case.fields.${c}`;

export const quarantineCaseMeta: EntityMeta = withColumnConstraints({
  entity: "quarantine_case",
  translation_key: "quarantine_case",
  entities_ns: "avalon",
  uid: "uuid",
  display_field: "reason",
  columns: [
    { key: "object_uuid", label_key: F_quarantine_case("object_uuid"), type: "uuid", order: 10 },
    { key: "case_type", label_key: F_quarantine_case("case_type"), type: "text", order: 15 },
    { key: "status", label_key: F_quarantine_case("status"), type: "text", order: 20 },
    { key: "reason", label_key: F_quarantine_case("reason"), type: "text", order: 30 },
    { key: "retention_until", label_key: F_quarantine_case("retention_until"), type: "datetime", order: 40 },
    { key: "engine", label_key: F_quarantine_case("engine"), type: "text", order: 50 },
  ],
  navigation: { group_path: ["storage"] },
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, QuarantineCaseEntity);

const F_public_asset = (c: string) => `avalon.entities.public_asset.fields.${c}`;

export const publicAssetMeta: EntityMeta = withColumnConstraints({
  entity: "public_asset",
  translation_key: "public_asset",
  entities_ns: "avalon",
  uid: "uuid",
  display_field: "asset_key",
  columns: [
    { key: "asset_key", label_key: F_public_asset("asset_key"), type: "text", order: 10 },
    { key: "public_path", label_key: F_public_asset("public_path"), type: "text", order: 20 },
    { key: "status", label_key: F_public_asset("status"), type: "text", order: 30 },
    { key: "published_at", label_key: F_public_asset("published_at"), type: "datetime", order: 40 },
    { key: "withdrawn_at", label_key: F_public_asset("withdrawn_at"), type: "datetime", order: 50 },
  ],
  navigation: { group_path: ["storage"] },
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, PublicAssetEntity);

const F_notification_rule = (c: string) => `avalon.entities.notification_rule.fields.${c}`;

export const notificationRuleMeta: EntityMeta = withColumnConstraints({
  entity: "notification_rule",
  translation_key: "notification_rule",
  entities_ns: "avalon",
  uid: "uuid",
  display_field: "event_type",
  columns: [
    { key: "event_type", label_key: F_notification_rule("event_type"), type: "text", order: 10 },
    { key: "channel", label_key: F_notification_rule("channel"), type: "text", order: 20 },
    { key: "perimeter", label_key: F_notification_rule("perimeter"), type: "text", order: 30 },
    { key: "enabled", label_key: F_notification_rule("enabled"), type: "boolean", order: 40 },
    { key: "target_email", label_key: F_notification_rule("target_email"), type: "text", order: 50 },
    { key: "target_user_uuid", label_key: F_notification_rule("target_user_uuid"), type: "uuid", order: 60 },
    { key: "namespace_uuid", label_key: F_notification_rule("namespace_uuid"), type: "uuid", order: 70 },
    { key: "label", label_key: F_notification_rule("label"), type: "text", order: 80 },
  ],
  navigation: { group_path: ["settings"] },
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, NotificationRuleEntity);

const F_s3_credential = (c: string) => `avalon.entities.s3_credential.fields.${c}`;

export const s3CredentialMeta: EntityMeta = withColumnConstraints({
  entity: "s3_credential",
  translation_key: "s3_credential",
  entities_ns: "avalon",
  uid: "uuid",
  display_field: "label",
  columns: [
    { key: "label", label_key: F_s3_credential("label"), type: "text", order: 10 },
    { key: "access_key_id", label_key: F_s3_credential("access_key_id"), type: "text", order: 20 },
    // The grant set is a closed meaningful vocabulary — the ONLY permissions
    // a machine credential can ever exercise on the S3 surface (contract
    // actions mapping). jsonb array storage + badge type → the multi-badge
    // rendering/composer on every surface, never a raw JSON editor.
    {
      key: "permissions", label_key: F_s3_credential("permissions"), type: "badge", order: 25,
      badge: {
        values: {
          "avalon.upload": { label_key: "avalon.entities.s3_credential.permissions_values.upload", color: "emerald-300" },
          "avalon.download": { label_key: "avalon.entities.s3_credential.permissions_values.download", color: "sky-300" },
          "avalon.delete": { label_key: "avalon.entities.s3_credential.permissions_values.delete", color: "amber-300" },
        },
      },
    },
    { key: "status", label_key: F_s3_credential("status"), type: "text", order: 30 },
    { key: "expires_at", label_key: F_s3_credential("expires_at"), type: "datetime", order: 40 },
    { key: "last_used_at", label_key: F_s3_credential("last_used_at"), type: "datetime", order: 50 },
  ],
  navigation: { group_path: ["settings"] },
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, S3CredentialEntity);

const F_multipart_upload = (c: string) => `avalon.entities.multipart_upload.fields.${c}`;

export const multipartUploadMeta: EntityMeta = withColumnConstraints({
  entity: "multipart_upload",
  translation_key: "multipart_upload",
  entities_ns: "avalon",
  uid: "uuid",
  display_field: "key",
  columns: [
    { key: "namespace_uuid", label_key: F_multipart_upload("namespace_uuid"), type: "uuid", order: 10 },
    { key: "key", label_key: F_multipart_upload("key"), type: "text", order: 20 },
    { key: "upload_id", label_key: F_multipart_upload("upload_id"), type: "text", order: 30 },
    { key: "state", label_key: F_multipart_upload("state"), type: "text", order: 40 },
    { key: "expires_at", label_key: F_multipart_upload("expires_at"), type: "datetime", order: 50 },
  ],
  navigation: { group_path: ["diagnostics"] },
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, MultipartUploadEntity);

const F_vault_entry = (c: string) => `avalon.entities.vault_entry.fields.${c}`;

/** vault_entry browse meta — the write-only explorer contract: the operator
 *  sees the key, its scope, the revision chain and WHO/WHEN wrote each
 *  revision (the retention window into secret lifecycle). `ciphertext` is
 *  deliberately ABSENT from the column list — writeMode:"only" already
 *  excludes it from the projection itself, and the browse surface must not
 *  even suggest the value exists as a readable field. */
export const vaultEntryMeta: EntityMeta = withColumnConstraints({
  entity: "vault_entry",
  translation_key: "vault_entry",
  entities_ns: "avalon",
  uid: "uuid",
  display_field: "key",
  columns: [
    { key: "scope", label_key: F_vault_entry("scope"), type: "text", order: 10 },
    { key: "key", label_key: F_vault_entry("key"), type: "text", order: 20 },
    { key: "revision", label_key: F_vault_entry("revision"), type: "integer", order: 30 },
  ],
  // The rotate/history row actions are NOT authored here — they synthesize
  // from the backing routes' entity_op declarations (makeServiceRoutes is
  // the source of truth: write_vault_entry carries op "rotate" — from a
  // row's perspective write IS rotation — and vault_entry_history carries
  // op "history"). The vault admin page orchestrates the ceremonies around
  // them; the enforcement rejects authored CTAs with no backing route.
  navigation: { group_path: ["settings"] },
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, VaultEntryEntity);

const F_file = (c: string) => `avalon.entities.file.fields.${c}`;

// R7.2 — the humanized vocabularies ride typed constants: two inline
// heterogeneous badge objects in the same columns array explode TS generic
// inference on withColumnConstraints (empirically measured); the explicit
// type annotation pins the shape once, the entries stay readable.
// Icon-badge extension (user-ratified 2026-12-28): the verbose scan_state
// badge carries the icon inside the pill at the label's left — the complete
// form. The security synthesis column below is the icon-ONLY form of the
// same truth: no label, the bare shield token-colored — the icon IS the badge.
const fileScanStateBadge: NonNullable<EntityMeta["columns"][number]["badge"]> = {
  values: {
    clean: { label_key: "avalon.files.scan_state.clean", color: "emerald-300", icon: "shield-check" },
    pending: { label_key: "avalon.files.scan_state.pending", color: "amber-300", icon: "shield-ellipsis" },
    infected: { label_key: "avalon.files.scan_state.infected", color: "red-300", icon: "shield-x" },
    invalid: { label_key: "avalon.files.scan_state.invalid", color: "red-300", icon: "shield-ban" },
    error: { label_key: "avalon.files.scan_state.error", color: "zinc-400", icon: "shield-question-mark" },
  },
};
// The icon-only security badge — stroke-readable shades (500-family), never
// the pill-suited 300s: in the icon-only form the token colors the ICON.
const fileSecurityBadge: NonNullable<EntityMeta["columns"][number]["badge"]> = {
  // solid-state-glyph anatomy (user verbatim 2026-12-28: "stroke bianco e
  // fill in quello che è") — the shield reads as a filled badge, never an
  // all-colored stroke
  icon_filled: true,
  values: {
    clean: { color: "emerald-500", icon: "shield-check" },
    pending: { color: "amber-500", icon: "shield-ellipsis" },
    infected: { color: "red-500", icon: "shield-x" },
    invalid: { color: "red-500", icon: "shield-ban" },
    error: { color: "zinc-400", icon: "shield-question-mark" },
  },
};
const fileVisibilityBadge: NonNullable<EntityMeta["columns"][number]["badge"]> = {
  values: {
    "private": { label_key: "avalon.files.visibility.private", color: "zinc-400" },
    "organization": { label_key: "avalon.files.visibility.organization", color: "sky-300" },
    "shared": { label_key: "avalon.files.visibility.shared", color: "violet-300" },
  },
};
/** The DRIVE EXPLORER file entity — the meta+operations surface the
 *  explorer consumes. NOT the storage-admin object entity: this is the
 *  bytepath projection truth (owner/namespace/prefix-scoped rows) with the
 *  ratified column set — internals (physical_bucket/key, entity_table/uuid,
 *  scan_detail, raw metadata) are NEVER exposed by construction. */
export const fileMeta: EntityMeta = withColumnConstraints({
  entity: "file",
  translation_key: "file",
  entities_ns: "avalon",
  uid: "uuid",
  // R7.3 — the finder/explorer identity law (user verbatim): the file NAME
  // is the row identity — pinned first, never hideable, always visible.
  // display_field:"key" was the pre-R7.2 inheritance and produced the
  // never-visible-never-toggleable pinned key column the dal now refuses
  // at construction (measured: ObjectEntity boot throw, 2026-12-27).
  display_field: "name",
  columns: [
    { key: "entity_table", label_key: F_file("entity_table"), type: "text", order: 900, hidden: true },
    { key: "entity_uuid", label_key: F_file("entity_uuid"), type: "text", order: 901, hidden: true },
    // R7.2 (D3 opzione-D ratificata): the security synthesis column — narrow,
    // first position, always visible. CONVERGED 2026-12-28 (user verbatim):
    // no longer a private renderer type — the canonical badge machine in its
    // icon-only form. The value mirrors scan_state server-side (one composi-
    // tion point), the caption hides (header_label_hidden) because the glyph
    // shield identifies the column — hideable:false like name, it never leaves.
    // E3a (user verbatim 2026-12-28): sticky at order 0 — the table opens
    // shield-first at the extreme left, inside the sticky identity chain
    // uuid(-1) → security(0) → name(1).
    // convict-row arc (user verbatim 2027-01-01): the shield cell carries WHY
    // the file is off — value_field projects the scan_state fact into the
    // icon-only anatomy (zero duplicated truth on the wire), the machine-owned
    // tooltip composes the humanized reason from the row's conviction facts —
    // the inline hand-rolled reason text is dead.
    { key: "security", label_key: F_file("security"), type: "badge", order: 0, kind: "virtual", sortable: false, sticky: true, hideable: false, icon: "shield", header_label_hidden: true, badge: fileSecurityBadge, value_field: "scan_state", row_tooltip: { when_field: "scan_class", key: "avalon.files.invalid_reason.{scan_class}", params: { claimed: "scan_claimed_format", detected: "scan_detected_format" }, param_vocab: "avalon.files.format" } },
    // The visible name is the BASENAME in context (the server serves it
    // since the beginning — the defect was the meta never declaring it);
    // the full-path key stays available in the column picker, never default.
    // slice S: name/folder_path/size_bytes/mime/versions_count/scan_state are
    // REAL calculated columns on ObjectEntity (plan §2-S1) — kind:"calculated"
    // is the machine contract (column-constraints validates the @Calculated
    // prop and injects nullable/pg_type from the class). `security` alone
    // stays virtual (client-composed).
    { key: "name", label_key: F_file("name"), type: "text", order: 2, kind: "calculated", sticky: true, hideable: false },
    { key: "key", label_key: F_file("key"), type: "text", order: 15, default_visible: false },
    // slice S: the folder filter target — exact-equality selects exactly one
    // level. NOT hidden:true — the machine strips hidden columns from the
    // served meta entirely (never filterable, column-constraints.ts:119);
    // off-default keeps it wire-filterable/sortable, picker-available for
    // power users, invisible in the default table (plan §27 S-T5-AMEND).
    { key: "folder_path", label_key: F_file("folder_path"), type: "text", order: 16, kind: "calculated", default_visible: false },
    { key: "size_bytes", label_key: F_file("size_bytes"), type: "number", order: 20, kind: "calculated", uom: { kind: "digital", unit: "byte" } },
    // ordini utente verbatim 2027-01-01 notte: la colonna icone e' STICKY e
    // non deselezionabile come sicurezza — la catena fissa della tabella e'
    // sicurezza(0) → tipo(1) → nome(2). Le icone sono la famiglia Bootstrap
    // filetype/file-earmark — le stesse dell'export dialog, rappresentative
    // del tipo reale — risolte dalla macchina via DynamicIcon bi:-prefix.
    { key: "file_type", label_key: F_file("file_type"), type: "badge", order: 1, kind: "calculated", sortable: false, sticky: true, hideable: false, header_label_hidden: true, row_tooltip: { key: "avalon.files.filetype.{file_type}" }, badge: {
    // icon-only anatomy (no label_key on the values — the pill never born):
    // the icon IS the type glance, the machine-owned row_tooltip carries
    // the humanized type name on hover — same anatomy as the shield.
    values: {
      pdf: { color: "red-400", icon: "bi:filetype-pdf" },
      png: { color: "violet-400", icon: "bi:filetype-png" },
      jpeg: { color: "violet-400", icon: "bi:filetype-jpg" },
      gif: { color: "violet-400", icon: "bi:filetype-gif" },
      webp: { color: "violet-400", icon: "bi:file-earmark-image" },
      ooxml_word: { color: "sky-400", icon: "bi:filetype-docx" },
      ooxml_sheet: { color: "emerald-500", icon: "bi:filetype-xlsx" },
      ooxml_pres: { color: "amber-500", icon: "bi:filetype-pptx" },
      odf_text: { color: "sky-400", icon: "bi:file-earmark-word" },
      odf_sheet: { color: "emerald-500", icon: "bi:file-earmark-excel" },
      odf_pres: { color: "amber-500", icon: "bi:file-earmark-ppt" },
      zip: { color: "orange-400", icon: "bi:file-earmark-zip" },
      "7z": { color: "orange-400", icon: "bi:file-earmark-zip" },
      mp4: { color: "amber-400", icon: "bi:filetype-mp4" },
      text: { color: "teal-400", icon: "bi:filetype-txt" },
      document: { color: "sky-400", icon: "bi:file-earmark-word" },
      spreadsheet: { color: "emerald-500", icon: "bi:file-earmark-excel" },
      presentation: { color: "amber-500", icon: "bi:file-earmark-ppt" },
      image: { color: "violet-400", icon: "bi:file-earmark-image" },
      video: { color: "amber-400", icon: "bi:file-earmark-play" },
      audio: { color: "emerald-400", icon: "bi:file-earmark-music" },
      archive: { color: "orange-400", icon: "bi:file-earmark-zip" },
      code: { color: "sky-500", icon: "bi:file-earmark-code" },
      binary: { color: "zinc-400", icon: "bi:file-earmark-binary" },
    },
  } },
    { key: "mime", label_key: F_file("mime"), type: "text", order: 30, kind: "calculated", default_visible: false },
    { key: "versions_count", label_key: F_file("versions_count"), type: "integer", order: 35, kind: "calculated", default_visible: false },
    // scan_state/visibility hidden by default (the constant-noise repair) —
    // present in the column picker, humanized through the badge values when
    // the user turns them on. The security truth surfaces through the icon
    // column and the sheet, never through a column of repeated constants.
    { key: "scan_state", label_key: F_file("scan_state"), type: "badge", order: 40, kind: "calculated", default_visible: false, badge: fileScanStateBadge },
    // the conviction facts (D3) — projected for the row-level reason rendering,
    // never default-visible columns themselves: the truth surfaces inside the
    // name cell and the security sheet, the picker keeps them for power users.
    { key: "scan_class", label_key: F_file("scan_class"), type: "text", order: 41, kind: "calculated", default_visible: false },
    { key: "scan_reason", label_key: F_file("scan_reason"), type: "text", order: 42, kind: "calculated", default_visible: false },
    { key: "scan_claimed_format", label_key: F_file("scan_claimed_format"), type: "text", order: 43, kind: "calculated", default_visible: false },
    { key: "scan_detected_format", label_key: F_file("scan_detected_format"), type: "text", order: 44, kind: "calculated", default_visible: false },
    { key: "visibility", label_key: F_file("visibility"), type: "badge", order: 50, default_visible: false, badge: fileVisibilityBadge },
    { key: "created_at", label_key: F_file("created_at"), type: "datetime", order: 60, default_visible: false },
    { key: "updated_at", label_key: F_file("updated_at"), type: "datetime", order: 70 },
    // Round-2 ratified available-off-default columns — owner means something
    // real only in the shared view; retention/legal_hold facts live on the
    // object row.
    { key: "owner_user_uuid", label_key: F_file("owner_user_uuid"), type: "text", order: 80, default_visible: false },
    { key: "retention_until", label_key: F_file("retention_until"), type: "datetime", order: 81, default_visible: false },
    { key: "retention_mode", label_key: F_file("retention_mode"), type: "text", order: 82, default_visible: false },
    { key: "legal_hold", label_key: F_file("legal_hold"), type: "boolean", order: 83, default_visible: false },
  ],
  navigation: { group_path: ["storage"] },
  table: {
    default_view: "table",
    default_sort: UPDATED_DESC,
    default_page_size: 25,
    page_size_options: [10, 25, 50],
    // D2 ratificata 2027-01-01 — the bulk surface of files_rescan: one op
    // lives in two menus because the entity_op composition pins a single
    // placement; the selection-toolbar entry is authored here and merges
    // with the synthesized row one at meta-serve time.
    bulk_custom_actions: [
      { action_name: "rescan", translation_key: "avalon.files.actions.rescan", icon: "scan-search", requires_selection: true },
    ],
  },
}, ObjectEntity);
