/**
 * Files explorer actions — the personal-files RPC surface
 * (feature-drive-file-explorer). Same product-family pattern as the vault:
 * `auth: "user"` + AUTHENTICATED_USER — every authenticated person owns a
 * personal space, the owner-scoping enforcement lives inside the service
 * (never trust a caller-supplied identity, never leak existence — cross-user
 * probing is indistinguishable from non-existence).
 *
 * Transport layer only: auth, payload validation, ONE service call, response.
 */
import { z } from "zod";
import { Permission, type RpcRoute } from "@primebrick/sdk";
import { filesBrowserService } from "../../services/files-browser.js";
import { BytepathError } from "../../services/bytepath.js";
import { filesSharingService } from "../../services/files-sharing.js";

const prefixSchema = z.string().max(1024).default("");
const treeSchema = z.object({ prefix: prefixSchema });
const listSchema = z.object({
  prefix: prefixSchema,
  page: z.preprocess((v) => (typeof v === "bigint" ? Number(v) : v), z.number().int().min(1).default(1)),
  page_size: z.preprocess((v) => (typeof v === "bigint" ? Number(v) : v), z.number().int().min(1).max(500).default(100)),
});
const createFolderSchema = z.object({ prefix: prefixSchema, name: z.string().min(1).max(255) });
const uploadInitSchema = z.object({
  prefix: prefixSchema.optional().default(""),
  name: z.string().min(1).max(255).optional().default(""),
  mime: z.string().min(1).max(255),
  size_bytes: z.preprocess((v) => (typeof v === "bigint" ? Number(v) : v), z.number().int().min(0)),
  // object_uuid mode (S-SHARE): re-versioning a SHARED file aims the byte leg
  // at the original object's namespace+key — the write right over the object
  // is the whole gate. Absent it, the upload composes prefix+name inside the
  // caller's personal namespace as always.
  object_uuid: z.string().uuid().optional(),
});
const objectUuidSchema = z.object({ object_uuid: z.string().uuid() });
const uploadCompleteSchema = z.object({
  upload_id: z.string().min(16).max(120),
  parts: z
    .array(
      z.object({
        part_number: z.preprocess((v) => (typeof v === "bigint" ? Number(v) : v), z.number().int().min(1).max(10000)),
        etag: z.string().min(8).max(128),
      }),
    )
    .min(1)
    .max(10000),
});
const uploadAbortSchema = z.object({ upload_id: z.string().min(16).max(120) });
const bulkItemsSchema = z.object({
  // extJsonParse forces every integer token to native bigint on the wire (entity-router
  // canon) — the platform {items:[{uuid,version}]} contract arrives with bigint versions.
  items: z.array(z.object({ uuid: z.string().uuid(), version: z.union([z.bigint(), z.string(), z.number()]).nullish() })).min(1).max(200),
});
const versionUuidSchema = z.object({ version_uuid: z.string().uuid() });
const grantSchema = z.object({
  object_uuid: z.string().uuid().optional(),
  namespace_uuid: z.string().uuid().optional(),
  prefix: z.string().max(1024).optional(),
  grantee_type: z.enum(["user", "org", "team"]),
  grantee_id: z.string().min(1).max(255),
  rights: z.array(z.enum(["read", "write", "delete", "share"])).min(1).max(4),
});
const revokeGrantSchema = z.object({ grant_uuid: z.string().uuid() });
const listGrantsSchema = z.object({
  object_uuid: z.string().uuid().optional(),
  namespace_uuid: z.string().uuid().optional(),
  prefix: z.string().max(1024).optional(),
});
const shareLinkCreateSchema = z.object({
  object_uuid: z.string().uuid(),
  expires_at: z.string().min(8).max(64),
  burn_after_read: z.boolean().default(false),
  recipients: z.array(z.string().max(320)).max(50).optional(),
});
const shareLinkRevokeSchema = z.object({ link_uuid: z.string().uuid() });

/** Resolve the caller's user uuid — the perimeter of every action. System
 *  callers rejected: a machine has no personal files space. */
function callerUuid(ctx: { user?: { id?: string; isSystem?: boolean } | null }): string {
  const id = ctx.user?.id;
  if (!id || ctx.user?.isSystem) throw new Error("authenticated user required — the personal files space belongs to people");
  return id;
}

export const filesActionRoutes: RpcRoute[] = [
  {
    method: "POST",
    path: "/api/v1/actions/files_tree",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Browse the folder tree one level deep",
      description:
        "Returns the caller's personal disk and the folders exactly one level below the given prefix — S3 delimiter semantics, lazy branch loading. First access JIT-provisions the personal namespace: the user never performs provisioning ceremonies.",
      tags: ["files"],
    },
    body: (raw) => treeSchema.parse(raw ?? {}),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof treeSchema>;
      return filesBrowserService.tree(userUuid, input.prefix ?? "", `user:${userUuid}`);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_usage",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Disk usage and quota surface",
      description:
        "Exact live-query accounting of the caller's personal disk: used bytes with the live/history split (live file vs version history), the resolved cap, percent used, the warn level at the configurable 10/5/1 remaining-percent thresholds, and the effective retention echo.",
      tags: ["files"],
    },
    body: (raw) => (raw ?? {}),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      return filesBrowserService.usage(userUuid, `user:${userUuid}`);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_list",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "List the files exactly at one folder level",
      description:
        "Objects directly inside the prefix, never deeper — the tree filter-controller semantics. Owner-scoped at query level: other people's files are invisible whatever prefix the caller supplies.",
      tags: ["files"],
    },
    body: (raw) => listSchema.parse(raw ?? {}),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof listSchema>;
      return filesBrowserService.listFolder(userUuid, input.prefix ?? "", `user:${userUuid}`, input.page, input.page_size);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_create_folder",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    entity_op: {
      entity: "file",
      op: "new_folder",
      cta: { translation_key: "avalon.files.new_folder", icon: "folder-plus", placement: "entity" },
    },
    openapi: {
      summary: "Create an empty folder",
      description:
        "Virtual-prefix model: a zero-byte marker object keeps the folder segment alive before any file exists inside it. Idempotent — re-creating an existing folder is a success, never an error.",
      tags: ["files"],
    },
    body: (raw) => createFolderSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof createFolderSchema>;
      return filesBrowserService.createFolder(userUuid, input.prefix ?? "", input.name, `user:${userUuid}`);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_upload_init",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    entity_op: {
      entity: "file",
      op: "upload",
      crud_action: "create.single",
      cta: { translation_key: "avalon.files.upload", icon: "upload" },
    },
    openapi: {
      summary: "Open a multipart upload session inside the personal space",
      description:
        "R7.2 multipart-only: composes the object key from the current folder prefix and opens a multipart session — upload_id (the byte-leg capability), the server-declared part size and the part upload URL template. The browser slices the file zero-copy; the proxy buffers ONE part at a time, so memory stays constant whatever the file size. The single-shot upload_url is dead for the browser path.",
      tags: ["files"],
    },
    body: (raw) => uploadInitSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof uploadInitSchema>;
      return filesBrowserService.uploadInit(userUuid, ctx.user?.org_uuid ?? null, input, `user:${userUuid}`, ctx.user?.team_uuids ?? []);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_upload_complete",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Complete a multipart upload session",
      description:
        "Validates the declared parts against the staged ones (ascending order, etag match, 5 MiB minimum except the last), assembles server-side and funnels the bytes through the SAME scan/quota/versioning gates as every byte ingress — the write-gate re-runs at complete time, never trusting the mint-time state. Parts staging is cleaned up best-effort.",
      tags: ["files"],
    },
    body: (raw) => uploadCompleteSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof uploadCompleteSchema>;
      return filesBrowserService.uploadComplete(userUuid, ctx.user?.org_uuid ?? null, input.upload_id, input.parts, `user:${userUuid}`, ctx.user?.team_uuids ?? []);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_upload_abort",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Abort a multipart upload session",
      description: "The user-initiated cancel: drops the staged parts and closes the session. The TTL reaper owns abandonment either way.",
      tags: ["files"],
    },
    body: (raw) => uploadAbortSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof uploadAbortSchema>;
      return filesBrowserService.uploadAbort(userUuid, input.upload_id, `user:${userUuid}`);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_object_security",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    entity_op: {
      entity: "file",
      op: "security_state",
      cta: { translation_key: "avalon.files.security.action", icon: "shield-check" },
    },
    openapi: {
      summary: "The security read-model of a file",
      description:
        "R7.2 'Stato di sicurezza' sheet data plane (hosted, never remote): scan evidence per layer (engine, signatures, timestamps), the stored copies (version chain), retention state, access shape, the quarantine case when one exists. Owner-scoped — cross-user probing is indistinguishable from non-existence.",
      tags: ["files"],
    },
    body: (raw) => objectUuidSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof objectUuidSchema>;
      return filesBrowserService.objectSecurity(userUuid, ctx.user?.org_uuid ?? null, input.object_uuid, `user:${userUuid}`, ctx.user?.team_uuids ?? []);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_download_init",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    entity_op: {
      entity: "file",
      op: "download",
      cta: {
        translation_key: "avalon.files.download",
        icon: "download",
        // D3 ratificata 2027-01-01 — byte-serving CTAs stay visible but inert
        // on every non-clean row: the serving gate would refuse them anyway,
        // the disabled menu item is what leads the user to the security sheet
        // (the explanation), never to an after-the-click error toast.
        disabled_on: { field: "scan_state", values: ["pending", "infected", "invalid", "error"] },
      },
    },
    openapi: {
      summary: "Mint a download ticket for an owned object",
      description:
        "Owner verification is the enforcement: the object must belong to the caller — anything else is 404, so existence never leaks. The scan-clean fail-closed serving gate stays as the second net underneath.",
      tags: ["files"],
    },
    body: (raw) => objectUuidSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof objectUuidSchema>;
      return filesBrowserService.downloadInit(userUuid, ctx.user?.org_uuid ?? null, input.object_uuid, `user:${userUuid}`, ctx.user?.team_uuids ?? []);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_preview_init",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    entity_op: {
      entity: "file",
      op: "preview",
      cta: {
        translation_key: "avalon.files.preview",
        icon: "eye",
        disabled_on: { field: "scan_state", values: ["pending", "infected", "invalid", "error"] },
      },
    },
    openapi: {
      summary: "Mint a byte ticket for the read-only explorer preview",
      description:
        "Explorer read-only preview (ratifiche 2026-12-31): the preview is an owner-scoped read exactly like the download — same owner verification, same single-use short-lived ticket, same scan-clean serving gate underneath, never a bypass. The response shape mirrors files_download_init; the FE appends disposition=inline only for browser-sandboxed types (pdf), everything else is consumed as bytes.",
      tags: ["files"],
    },
    body: (raw) => objectUuidSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof objectUuidSchema>;
      return filesBrowserService.downloadInit(userUuid, ctx.user?.org_uuid ?? null, input.object_uuid, `user:${userUuid}`, ctx.user?.team_uuids ?? []);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_rescan",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    entity_op: {
      entity: "file",
      op: "rescan",
      cta: { translation_key: "avalon.files.actions.rescan", icon: "scan-search" },
    },
    openapi: {
      summary: "Re-scan one file or a bulk target on user demand",
      description:
        "User-driven rescan (D2 ratificata 2027-01-01): re-validates the current version of each target through the SAME format validator as ingest and republishes the antivirus scan — a real re-examination, never a format-only sham. Single file by object_uuid, an explicit list by object_uuids, or everything under a folder prefix. Owner-scoped like the whole family — cross-user targets are indistinguishable from non-existence. Serial processing, explicit per-file outcomes: convicted (quarantined with the specific reason), acquitted (a convicted file that now passes — the quarantine case closes false_positive), reexamined.",
      tags: ["files"],
    },
    body: (raw) =>
      z
        .object({
          object_uuid: z.string().uuid().optional(),
          object_uuids: z.array(z.string().uuid()).min(1).max(200).optional(),
          prefix: z.string().max(1024).optional(),
        })
        .parse(raw ?? {}),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as { object_uuid?: string; object_uuids?: string[]; prefix?: string };
      return filesBrowserService.rescan(userUuid, ctx.user?.org_uuid ?? null, input, `user:${userUuid}`, ctx.user?.team_uuids ?? []);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_delete/:uuid",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    entity_op: {
      entity: "file",
      op: "delete",
      crud_action: "delete.single",
      cta: { translation_key: "avalon.files.delete", icon: "trash", color: "destructive" },
    },
    openapi: {
      summary: "Delete an owned object",
      description:
        "Owner-scoped soft delete. Byte lifecycle (purge, retention windows) is the object-lifecycle lane's perimeter, never reimplemented here. The object identity rides the :uuid path segment — the governed entity-op dispatch fills it from the row uid and sends no body; direct RPC callers may still pass object_uuid in the body.",
      tags: ["files"],
    },
    body: (raw) => (raw ?? {}) as { object_uuid?: string },
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const objectUuid = ctx.params.uuid ?? (ctx.body as { object_uuid?: string }).object_uuid;
      if (!objectUuid) throw new Error("files_delete: object identity missing — :uuid path segment or object_uuid body field required");
      return filesBrowserService.deleteObject(userUuid, ctx.user?.org_uuid ?? null, objectUuid, `user:${userUuid}`, ctx.user?.team_uuids ?? []);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_delete",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Delete an owned object (body form)",
      description:
        "Compat alias of files_delete/:uuid for direct RPC callers passing object_uuid in the body — carries no entity_op binding: the governed machine dispatch goes through the templated path.",
      tags: ["files"],
    },
    body: (raw) => objectUuidSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof objectUuidSchema>;
      return filesBrowserService.deleteObject(userUuid, ctx.user?.org_uuid ?? null, input.object_uuid, `user:${userUuid}`, ctx.user?.team_uuids ?? []);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_rename/:uuid",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    entity_op: {
      entity: "file",
      op: "rename",
      cta: { translation_key: "avalon.files.rename", icon: "text-cursor-input" },
    },
    openapi: {
      summary: "Rename an owned object",
      description:
        "Owner-scoped (write right) metadata-only rename — design ratificato verbatim utente 2027-01-01 notte: the physical bytes never move (physical_key lives decoupled in object_versions), the logical key is pure metadata, the rename is one row update even for very large files. The folder prefix is invariant — rename never moves. The dialog anatomy (separate filename/extension inputs, extensionless allowed, dotfiles all-filename) is a consumer composition concern; the wire carries the final assembled name. Collision with a live sibling is a human-readable 409.",
      tags: ["files"],
    },
    body: (raw) => (raw ?? {}) as { object_uuid?: string; new_name?: string },
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const objectUuid = ctx.params.uuid ?? (ctx.body as { object_uuid?: string }).object_uuid;
      const newName = (ctx.body as { new_name?: string }).new_name;
      if (!objectUuid) throw new Error("files_rename: object identity missing — :uuid path segment or object_uuid body field required");
      if (!newName) throw new BytepathError(422, "RENAME_EMPTY_NAME", "the new name is empty");
      return filesBrowserService.renameObject(userUuid, ctx.user?.org_uuid ?? null, objectUuid, newName, `user:${userUuid}`, ctx.user?.team_uuids ?? []);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_delete_bulk",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    entity_op: {
      entity: "file",
      op: "delete_bulk",
      crud_action: "delete.bulk",
      cta: { translation_key: "avalon.files.delete", icon: "trash", color: "destructive" },
    },
    openapi: {
      summary: "Delete a batch of owned objects",
      description:
        "Owner-scoped soft delete applied per object inside one request — the bulk counterpart of files_delete, same enforcement per row. Partial outcomes surface per-uuid so the consumer can report exactly what failed.",
      tags: ["files"],
    },
    body: (raw) => bulkItemsSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof bulkItemsSchema>;
      const failures: { object_uuid: string; error: string }[] = [];
      let deleted = 0;
      for (const objectUuid of input.items.map((it) => it.uuid)) {
        try {
          await filesBrowserService.deleteObject(userUuid, ctx.user?.org_uuid ?? null, objectUuid, `user:${userUuid}`, ctx.user?.team_uuids ?? []);
          deleted += 1;
        } catch (err) {
          failures.push({ object_uuid: objectUuid, error: err instanceof Error ? err.message : "delete failed" });
        }
      }
      return { deleted, failures };
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_versions",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "List the version chain of an owned object",
      description:
        "The recovery read-model of the ratified versioning semantics (replace + keep history): every non-deleted version of the object, newest-first — seq, size, sha256, scan state. Owner-scoped: cross-user probing is indistinguishable from non-existence.",
      tags: ["files"],
    },
    body: (raw) => objectUuidSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof objectUuidSchema>;
      return filesBrowserService.listVersions(userUuid, ctx.user?.org_uuid ?? null, input.object_uuid, `user:${userUuid}`, ctx.user?.team_uuids ?? []);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_download_version",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Mint a download ticket for a historic version",
      description:
        "The recovery capability: serves exactly the requested version of an owned object — the ticket pins object_version_uuid, so a later re-upload can never swap what the ticket serves. The scan-clean fail-closed gate applies to historic bytes identically.",
      tags: ["files"],
    },
    body: (raw) => versionUuidSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof versionUuidSchema>;
      return filesBrowserService.downloadVersionInit(userUuid, ctx.user?.org_uuid ?? null, input.version_uuid, `user:${userUuid}`, ctx.user?.team_uuids ?? []);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_grant",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    entity_op: {
      entity: "file",
      op: "share",
      cta: {
        translation_key: "avalon.files.share.open",
        icon: "share-2",
        disabled_on: { field: "scan_state", values: ["pending", "infected", "invalid", "error"] },
      },
    },
    openapi: {
      summary: "Grant rights on a file or folder to a user, org, or team",
      description:
        "The sharing write-path (S-SHARE): exactly one live row per target+grantee — re-granting replaces the rights atomically. Gated by the share right: the owner always can, anyone else only if explicitly authorized. Invisible targets answer 404 like everything else.",
      tags: ["files"],
    },
    body: (raw) => grantSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof grantSchema>;
      return filesSharingService.grant({
        object_uuid: input.object_uuid,
        namespace_uuid: input.namespace_uuid,
        prefix: input.prefix,
        grantee_type: input.grantee_type,
        grantee_id: input.grantee_id,
        rights: input.rights,
        userUuid,
        orgUuid: ctx.user?.org_uuid ?? null,
        teamUuids: ctx.user?.team_uuids ?? [],
      }, `user:${userUuid}`);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_revoke",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Revoke a grant",
      description: "Same share-right gate as granting. The access dies immediately — the resolution is live at access time.",
      tags: ["files"],
    },
    body: (raw) => revokeGrantSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof revokeGrantSchema>;
      return filesSharingService.revoke({ grant_uuid: input.grant_uuid, userUuid, orgUuid: ctx.user?.org_uuid ?? null, teamUuids: ctx.user?.team_uuids ?? [] }, `user:${userUuid}`);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_grants",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "List the direct grants on a file or folder",
      description: "The share dialog's read model — the rows exactly as they are, never derived.",
      tags: ["files"],
    },
    body: (raw) => listGrantsSchema.parse(raw ?? {}),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof listGrantsSchema>;
      return filesSharingService.listGrants({
        object_uuid: input.object_uuid,
        namespace_uuid: input.namespace_uuid,
        prefix: input.prefix,
        userUuid,
        orgUuid: ctx.user?.org_uuid ?? null,
        teamUuids: ctx.user?.team_uuids ?? [],
      }, `user:${userUuid}`);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_shared_with_me",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Everything shared with the caller — files and folders",
      description:
        "The discovery read-model (Condivisi con me): direct object grants plus the live content of prefix grants, materialized at read time — inheritance is never copied. Own content never appears.",
      tags: ["files"],
    },
    body: (raw) => (raw ?? {}),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      return filesSharingService.sharedWithMe({ userUuid, orgUuid: ctx.user?.org_uuid ?? null, teamUuids: ctx.user?.team_uuids ?? [] }, `user:${userUuid}`);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_share_link_create",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Mint an anonymous share link on a file",
      description:
        "The capability is a 256-bit token — only its sha256 hash persists. Free expiry date, opt-in burn-after-first-completed-download, optional Herald delivery to recipients. Gated by the share right.",
      tags: ["files"],
    },
    body: (raw) => shareLinkCreateSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof shareLinkCreateSchema>;
      return filesSharingService.createShareLink({
        object_uuid: input.object_uuid,
        expires_at: input.expires_at,
        burn_after_read: input.burn_after_read,
        recipients: input.recipients,
        userUuid,
        orgUuid: ctx.user?.org_uuid ?? null,
        teamUuids: ctx.user?.team_uuids ?? [],
      }, `user:${userUuid}`);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_share_links",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "List the share links on a file",
      description: "The creator's management surface — expiry, use counts, burn state. Gated by the share right.",
      tags: ["files"],
    },
    body: (raw) => objectUuidSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof objectUuidSchema>;
      return filesSharingService.listShareLinks({ object_uuid: input.object_uuid, userUuid, orgUuid: ctx.user?.org_uuid ?? null, teamUuids: ctx.user?.team_uuids ?? [] }, `user:${userUuid}`);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_share_link_revoke",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Revoke a share link — it dies immediately",
      description: "Semantica forte: revocation wins over natural expiry, always. Gated by the share right.",
      tags: ["files"],
    },
    body: (raw) => shareLinkRevokeSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof shareLinkRevokeSchema>;
      return filesSharingService.revokeShareLink({ link_uuid: input.link_uuid, userUuid, orgUuid: ctx.user?.org_uuid ?? null, teamUuids: ctx.user?.team_uuids ?? [] }, `user:${userUuid}`);
    },
  },
];
