/**
 * entities-route — canonical entity CRUD for the avalon catalog entities,
 * behind the SDK makeEntityRouter factory (auth → RBAC → validation → ONE
 * service call → RFC 7807). The BE /svc/<code> proxy is a pure transport hop.
 *
 *   /api/v1/entities/<entity>/meta|list|:uuid
 *
 * RBAC: exact per-op permissions from the closed SDK registry — never the
 * admin sentinel. The {entity, translations} write envelope becomes
 * {entity}-only: translation writes are gateway-owned.
 */
import {
  Permission,
  ValidationError,
  type EntityRouteDecl,
  type EntityServiceLike,
} from "@primebrick/sdk";

import {
  NamespacesService,
  ObjectsService,
  ObjectVersionsService,
  ObjectGrantsService,
  AccessTicketsService,
  ScanEventsService,
  QuarantineCasesService,
  PublicAssetsService,
  NotificationRulesService,
  S3CredentialsService,
  MultipartUploadsService,
} from "../../modules/catalog/services.js";
import { VaultEntriesService } from "../../services/vault-entries.js";
import { FilesService } from "../../modules/catalog/files.service.js";
import {
  namespaceMeta,
  objectMeta,
  objectVersionMeta,
  objectGrantMeta,
  accessTicketMeta,
  scanEventMeta,
  quarantineCaseMeta,
  publicAssetMeta,
  notificationRuleMeta,
  s3CredentialMeta,
  multipartUploadMeta,
  fileMeta,
  vaultEntryMeta,
} from "../../modules/catalog/metas.js";

/**
 * {entity} write envelope — strict, no translations sibling (piggyback
 * translation writes are gateway-owned; a US entity route must not accept
 * them — same contract as the BE's entityOnlyWriteBody).
 */
function entityBody(raw: unknown): { entity: Record<string, unknown> } {
  const body = raw as Record<string, unknown>;
  if (
    body?.translations !== undefined ||
    !body?.entity ||
    typeof body.entity !== "object" ||
    Array.isArray(body.entity)
  ) {
    throw new ValidationError("Request body must be { entity: {...} }");
  }
  return { entity: body.entity as Record<string, unknown> };
}

/**
 * notification_rule write envelope — the P6 polymorphic target contract
 * enforced at the write boundary: channel=email requires target_email (valid
 * email) and forbids target_user_uuid; channel=push the inverse. Vocabulary
 * mirrors the DB CHECK constraints — invalid input is a client error (4xx),
 * never a database round-trip. The DB CHECK stays as the second net.
 */
import { z } from "zod";

const NOTIFICATION_EVENTS = [
  "quarantine_created", "scan_error", "quarantine_purge_imminent", "quarantine_purged",
  "asset_auto_withdrawn", "credential_expiring", "credential_never_used", "multipart_stalled",
  "namespace_disabled", "object_uploaded", "object_downloaded", "object_deleted", "object_purged",
] as const;

const notificationRuleEntitySchema = z
  .object({
    event_type: z.enum(NOTIFICATION_EVENTS),
    channel: z.enum(["email", "push"]),
    target_email: z.string().email().max(320).nullish(),
    target_user_uuid: z.string().uuid().nullish(),
    org_uuid: z.string().uuid().nullish(),
    namespace_uuid: z.string().uuid().nullish(),
    perimeter: z.enum(["any", "public", "private"]).optional(),
    enabled: z.boolean().optional(),
    label: z.string().max(255).nullish(),
  })
  .passthrough()
  .superRefine((val, ctx) => {
    if (val.channel === "email") {
      if (!val.target_email) ctx.addIssue({ code: "custom", path: ["target_email"], message: "email channel requires target_email" });
      if (val.target_user_uuid) ctx.addIssue({ code: "custom", path: ["target_user_uuid"], message: "email channel forbids target_user_uuid" });
    }
    if (val.channel === "push") {
      if (!val.target_user_uuid) ctx.addIssue({ code: "custom", path: ["target_user_uuid"], message: "push channel requires target_user_uuid" });
      if (val.target_email) ctx.addIssue({ code: "custom", path: ["target_email"], message: "push channel forbids target_email" });
    }
  });

function notificationRuleBody(raw: unknown): { entity: Record<string, unknown> } {
  const { entity } = entityBody(raw);
  const parsed = notificationRuleEntitySchema.safeParse(entity);
  if (!parsed.success) {
    throw new ValidationError(
      `Invalid notification_rule: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`,
    );
  }
  return { entity };
}

/** Entity declarations — makeServiceRoutes derives BOTH the CRUD routers
 *  and their OpenAPI path blocks from this single config set. */
export const avalonEntityDecls: EntityRouteDecl[] = [
  {
    entityName: "namespace",
    spec: { tag: "namespaces", label: "namespace" },
    service: new NamespacesService() as unknown as EntityServiceLike,
    meta: namespaceMeta,
    schemas: { createBody: entityBody, updateBody: entityBody },
    permissions: {
      meta: [Permission.AVALON_NAMESPACE_READ_ALL],
      list: [Permission.AVALON_NAMESPACE_READ_ALL],
      get: [Permission.AVALON_NAMESPACE_READ_SINGLE],
      create: [Permission.AVALON_NAMESPACE_CREATE_SINGLE],
      update: [Permission.AVALON_NAMESPACE_UPDATE_SINGLE],
      delete: [Permission.AVALON_NAMESPACE_DELETE_SINGLE],
      restore: [Permission.AVALON_NAMESPACE_RESTORE_SINGLE],
      audit: [Permission.AVALON_NAMESPACE_READ_AUDIT],
      bulkDelete: [Permission.AVALON_NAMESPACE_DELETE_BULK],
      bulkRestore: [Permission.AVALON_NAMESPACE_RESTORE_BULK],
      bulkUpdate: [Permission.AVALON_NAMESPACE_UPDATE_BULK],
    },
  },
  {
    entityName: "object",
    spec: { tag: "objects", label: "object" },
    service: new ObjectsService() as unknown as EntityServiceLike,
    meta: objectMeta,
    schemas: { createBody: entityBody, updateBody: entityBody },
    permissions: {
      meta: [Permission.AVALON_OBJECT_READ_ALL],
      list: [Permission.AVALON_OBJECT_READ_ALL],
      get: [Permission.AVALON_OBJECT_READ_SINGLE],
      create: [Permission.AVALON_OBJECT_CREATE_SINGLE],
      update: [Permission.AVALON_OBJECT_UPDATE_SINGLE],
      delete: [Permission.AVALON_OBJECT_DELETE_SINGLE],
      restore: [Permission.AVALON_OBJECT_RESTORE_SINGLE],
      audit: [Permission.AVALON_OBJECT_READ_AUDIT],
      bulkDelete: [Permission.AVALON_OBJECT_DELETE_BULK],
      bulkRestore: [Permission.AVALON_OBJECT_RESTORE_BULK],
      bulkUpdate: [Permission.AVALON_OBJECT_UPDATE_BULK],
    },
  },
  {
    entityName: "object_version",
    spec: { tag: "object_versions", label: "object version" },
    service: new ObjectVersionsService() as unknown as EntityServiceLike,
    meta: objectVersionMeta,
    schemas: { createBody: entityBody, updateBody: entityBody },
    permissions: {
      meta: [Permission.AVALON_OBJECT_VERSION_READ_ALL],
      list: [Permission.AVALON_OBJECT_VERSION_READ_ALL],
      get: [Permission.AVALON_OBJECT_VERSION_READ_SINGLE],
      create: [Permission.AVALON_OBJECT_VERSION_CREATE_SINGLE],
      update: [Permission.AVALON_OBJECT_VERSION_UPDATE_SINGLE],
      delete: [Permission.AVALON_OBJECT_VERSION_DELETE_SINGLE],
      restore: [Permission.AVALON_OBJECT_VERSION_RESTORE_SINGLE],
      audit: [Permission.AVALON_OBJECT_VERSION_READ_AUDIT],
      bulkDelete: [Permission.AVALON_OBJECT_VERSION_DELETE_BULK],
      bulkRestore: [Permission.AVALON_OBJECT_VERSION_RESTORE_BULK],
      bulkUpdate: [Permission.AVALON_OBJECT_VERSION_UPDATE_BULK],
    },
  },
  {
    entityName: "object_grant",
    spec: { tag: "object_grants", label: "object grant" },
    service: new ObjectGrantsService() as unknown as EntityServiceLike,
    meta: objectGrantMeta,
    schemas: { createBody: entityBody, updateBody: entityBody },
    permissions: {
      meta: [Permission.AVALON_OBJECT_GRANT_READ_ALL],
      list: [Permission.AVALON_OBJECT_GRANT_READ_ALL],
      get: [Permission.AVALON_OBJECT_GRANT_READ_SINGLE],
      create: [Permission.AVALON_OBJECT_GRANT_CREATE_SINGLE],
      update: [Permission.AVALON_OBJECT_GRANT_UPDATE_SINGLE],
      delete: [Permission.AVALON_OBJECT_GRANT_DELETE_SINGLE],
      restore: [Permission.AVALON_OBJECT_GRANT_RESTORE_SINGLE],
      audit: [Permission.AVALON_OBJECT_GRANT_READ_AUDIT],
      bulkDelete: [Permission.AVALON_OBJECT_GRANT_DELETE_BULK],
      bulkRestore: [Permission.AVALON_OBJECT_GRANT_RESTORE_BULK],
      bulkUpdate: [Permission.AVALON_OBJECT_GRANT_UPDATE_BULK],
    },
  },
  {
    entityName: "access_ticket",
    spec: { tag: "access_tickets", label: "access ticket" },
    service: new AccessTicketsService() as unknown as EntityServiceLike,
    meta: accessTicketMeta,
    schemas: { createBody: entityBody, updateBody: entityBody },
    permissions: {
      meta: [Permission.AVALON_ACCESS_TICKET_READ_ALL],
      list: [Permission.AVALON_ACCESS_TICKET_READ_ALL],
      get: [Permission.AVALON_ACCESS_TICKET_READ_SINGLE],
      create: [Permission.AVALON_ACCESS_TICKET_CREATE_SINGLE],
      update: [Permission.AVALON_ACCESS_TICKET_UPDATE_SINGLE],
      delete: [Permission.AVALON_ACCESS_TICKET_DELETE_SINGLE],
      restore: [Permission.AVALON_ACCESS_TICKET_RESTORE_SINGLE],
      audit: [Permission.AVALON_ACCESS_TICKET_READ_AUDIT],
      bulkDelete: [Permission.AVALON_ACCESS_TICKET_DELETE_BULK],
      bulkRestore: [Permission.AVALON_ACCESS_TICKET_RESTORE_BULK],
      bulkUpdate: [Permission.AVALON_ACCESS_TICKET_UPDATE_BULK],
    },
  },
  {
    entityName: "scan_event",
    spec: { tag: "scan_events", label: "scan event" },
    service: new ScanEventsService() as unknown as EntityServiceLike,
    meta: scanEventMeta,
    schemas: { createBody: entityBody, updateBody: entityBody },
    permissions: {
      meta: [Permission.AVALON_SCAN_EVENT_READ_ALL],
      list: [Permission.AVALON_SCAN_EVENT_READ_ALL],
      get: [Permission.AVALON_SCAN_EVENT_READ_SINGLE],
      create: [Permission.AVALON_SCAN_EVENT_CREATE_SINGLE],
      update: [Permission.AVALON_SCAN_EVENT_UPDATE_SINGLE],
      delete: [Permission.AVALON_SCAN_EVENT_DELETE_SINGLE],
      restore: [Permission.AVALON_SCAN_EVENT_RESTORE_SINGLE],
      audit: [Permission.AVALON_SCAN_EVENT_READ_AUDIT],
      bulkDelete: [Permission.AVALON_SCAN_EVENT_DELETE_BULK],
      bulkRestore: [Permission.AVALON_SCAN_EVENT_RESTORE_BULK],
      bulkUpdate: [Permission.AVALON_SCAN_EVENT_UPDATE_BULK],
    },
  },
  {
    entityName: "quarantine_case",
    spec: { tag: "quarantine_cases", label: "quarantine case" },
    service: new QuarantineCasesService() as unknown as EntityServiceLike,
    meta: quarantineCaseMeta,
    schemas: { createBody: entityBody, updateBody: entityBody },
    permissions: {
      meta: [Permission.AVALON_QUARANTINE_CASE_READ_ALL],
      list: [Permission.AVALON_QUARANTINE_CASE_READ_ALL],
      get: [Permission.AVALON_QUARANTINE_CASE_READ_SINGLE],
      create: [Permission.AVALON_QUARANTINE_CASE_CREATE_SINGLE],
      update: [Permission.AVALON_QUARANTINE_CASE_UPDATE_SINGLE],
      delete: [Permission.AVALON_QUARANTINE_CASE_DELETE_SINGLE],
      restore: [Permission.AVALON_QUARANTINE_CASE_RESTORE_SINGLE],
      audit: [Permission.AVALON_QUARANTINE_CASE_READ_AUDIT],
      bulkDelete: [Permission.AVALON_QUARANTINE_CASE_DELETE_BULK],
      bulkRestore: [Permission.AVALON_QUARANTINE_CASE_RESTORE_BULK],
      bulkUpdate: [Permission.AVALON_QUARANTINE_CASE_UPDATE_BULK],
    },
  },
  {
    entityName: "public_asset",
    spec: { tag: "public_assets", label: "public asset" },
    service: new PublicAssetsService() as unknown as EntityServiceLike,
    meta: publicAssetMeta,
    schemas: { createBody: entityBody, updateBody: entityBody },
    permissions: {
      meta: [Permission.AVALON_PUBLIC_ASSET_READ_ALL],
      list: [Permission.AVALON_PUBLIC_ASSET_READ_ALL],
      get: [Permission.AVALON_PUBLIC_ASSET_READ_SINGLE],
      create: [Permission.AVALON_PUBLIC_ASSET_CREATE_SINGLE],
      update: [Permission.AVALON_PUBLIC_ASSET_UPDATE_SINGLE],
      delete: [Permission.AVALON_PUBLIC_ASSET_DELETE_SINGLE],
      restore: [Permission.AVALON_PUBLIC_ASSET_RESTORE_SINGLE],
      audit: [Permission.AVALON_PUBLIC_ASSET_READ_AUDIT],
      bulkDelete: [Permission.AVALON_PUBLIC_ASSET_DELETE_BULK],
      bulkRestore: [Permission.AVALON_PUBLIC_ASSET_RESTORE_BULK],
      bulkUpdate: [Permission.AVALON_PUBLIC_ASSET_UPDATE_BULK],
    },
  },
  {
    entityName: "notification_rule",
    spec: { tag: "notification_rules", label: "notification rule" },
    service: new NotificationRulesService() as unknown as EntityServiceLike,
    meta: notificationRuleMeta,
    schemas: { createBody: notificationRuleBody, updateBody: notificationRuleBody },
    permissions: {
      meta: [Permission.AVALON_NOTIFICATION_RULE_READ_ALL],
      list: [Permission.AVALON_NOTIFICATION_RULE_READ_ALL],
      get: [Permission.AVALON_NOTIFICATION_RULE_READ_SINGLE],
      create: [Permission.AVALON_NOTIFICATION_RULE_CREATE_SINGLE],
      update: [Permission.AVALON_NOTIFICATION_RULE_UPDATE_SINGLE],
      delete: [Permission.AVALON_NOTIFICATION_RULE_DELETE_SINGLE],
      restore: [Permission.AVALON_NOTIFICATION_RULE_RESTORE_SINGLE],
      audit: [Permission.AVALON_NOTIFICATION_RULE_READ_AUDIT],
      bulkDelete: [Permission.AVALON_NOTIFICATION_RULE_DELETE_BULK],
      bulkRestore: [Permission.AVALON_NOTIFICATION_RULE_RESTORE_BULK],
      bulkUpdate: [Permission.AVALON_NOTIFICATION_RULE_UPDATE_BULK],
    },
  },
  {
    entityName: "s3_credential",
    spec: { tag: "s3_credentials", label: "s3 credential" },
    service: new S3CredentialsService() as unknown as EntityServiceLike,
    meta: s3CredentialMeta,
    schemas: { createBody: entityBody, updateBody: entityBody },
    permissions: {
      meta: [Permission.AVALON_S3_CREDENTIAL_READ_ALL],
      list: [Permission.AVALON_S3_CREDENTIAL_READ_ALL],
      get: [Permission.AVALON_S3_CREDENTIAL_READ_SINGLE],
      // NO `create` — the naked entity create is physically unregistered.
      // Issuance (`/api/v1/actions/issue_s3_credential`) claims create.single
      // via crud_action: server-side generation is the ONLY birth a
      // credential can have — a hand-typed secret can never reach rest.
      update: [Permission.AVALON_S3_CREDENTIAL_UPDATE_SINGLE],
      delete: [Permission.AVALON_S3_CREDENTIAL_DELETE_SINGLE],
      restore: [Permission.AVALON_S3_CREDENTIAL_RESTORE_SINGLE],
      audit: [Permission.AVALON_S3_CREDENTIAL_READ_AUDIT],
      bulkDelete: [Permission.AVALON_S3_CREDENTIAL_DELETE_BULK],
      bulkRestore: [Permission.AVALON_S3_CREDENTIAL_RESTORE_BULK],
      bulkUpdate: [Permission.AVALON_S3_CREDENTIAL_UPDATE_BULK],
    },
  },
  {
    entityName: "multipart_upload",
    spec: { tag: "multipart_uploads", label: "multipart upload" },
    service: new MultipartUploadsService() as unknown as EntityServiceLike,
    meta: multipartUploadMeta,
    schemas: { createBody: entityBody, updateBody: entityBody },
    permissions: {
      meta: [Permission.AVALON_MULTIPART_UPLOAD_READ_ALL],
      list: [Permission.AVALON_MULTIPART_UPLOAD_READ_ALL],
      get: [Permission.AVALON_MULTIPART_UPLOAD_READ_SINGLE],
      create: [Permission.AVALON_MULTIPART_UPLOAD_CREATE_SINGLE],
      update: [Permission.AVALON_MULTIPART_UPLOAD_UPDATE_SINGLE],
      delete: [Permission.AVALON_MULTIPART_UPLOAD_DELETE_SINGLE],
      restore: [Permission.AVALON_MULTIPART_UPLOAD_RESTORE_SINGLE],
      audit: [Permission.AVALON_MULTIPART_UPLOAD_READ_AUDIT],
      bulkDelete: [Permission.AVALON_MULTIPART_UPLOAD_DELETE_BULK],
      bulkRestore: [Permission.AVALON_MULTIPART_UPLOAD_RESTORE_BULK],
      bulkUpdate: [Permission.AVALON_MULTIPART_UPLOAD_UPDATE_BULK],
    },
  },
  {
    entityName: "vault_entry",
    spec: { tag: "vault_entries", label: "vault entry" },
    service: new VaultEntriesService() as unknown as EntityServiceLike,
    meta: vaultEntryMeta,
    schemas: { createBody: entityBody, updateBody: entityBody },
    permissions: {
      meta: [Permission.AVALON_VAULT_ENTRY_READ_ALL],
      list: [Permission.AVALON_VAULT_ENTRY_READ_ALL],
      get: [Permission.AVALON_VAULT_ENTRY_READ_SINGLE],
      audit: [Permission.AVALON_VAULT_ENTRY_READ_AUDIT],
      // NO create/update/delete — birth+rotation ride ONLY the governed
      // write_vault_entry action (s3_credential precedent, user-ratified
      // D-V3-1); retention-purge governance is future work, and a naked
      // delete of a live revision would be a footgun with no safety shape.
    },
  },

  {
    entityName: "file",
    spec: { tag: "files", label: "file" },
    service: new FilesService() as unknown as EntityServiceLike,
    meta: fileMeta,
    schemas: { createBody: entityBody, updateBody: entityBody },
    // drivex slice S (plan toc-drive-explorer-arc-rebuild §2): the file
    // entity is a first-class canonical citizen — the bytepath projection
    // travels the machine list/get/delete/restore contract, scoped to the
    // caller's personal namespace inside FilesService. Read-path is
    // ADDITIVE: the explorer fork (files_list RPC) stays alive until
    // slice F migrates the page — no consumer of this endpoint exists yet.
    //
    // NO create — a file's ONLY birth is the multipart upload action
    // (s3_credential precedent: server-side generation is the only birth).
    // NO update — there is no generic file-edit form (D-C ratified):
    // rename/move are custom bytepath actions, never entity writes.
    // NO purge/duplicate/bulkUpdate — user-facing file lifecycle is
    // soft-delete/restore only.
    permissions: {
      meta: [Permission.AUTHENTICATED_USER],
      list: [Permission.AUTHENTICATED_USER],
      get: [Permission.AUTHENTICATED_USER],
      delete: [Permission.AUTHENTICATED_USER],
      restore: [Permission.AUTHENTICATED_USER],
      bulkDelete: [Permission.AUTHENTICATED_USER],
      bulkRestore: [Permission.AUTHENTICATED_USER],
    },
  },
];
