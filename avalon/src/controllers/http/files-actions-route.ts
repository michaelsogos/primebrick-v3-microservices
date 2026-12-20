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

const prefixSchema = z.string().max(1024).default("");
const treeSchema = z.object({ prefix: prefixSchema });
const listSchema = z.object({
  prefix: prefixSchema,
  page: z.preprocess((v) => (typeof v === "bigint" ? Number(v) : v), z.number().int().min(1).default(1)),
  page_size: z.preprocess((v) => (typeof v === "bigint" ? Number(v) : v), z.number().int().min(1).max(500).default(100)),
});
const createFolderSchema = z.object({ prefix: prefixSchema, name: z.string().min(1).max(255) });
const uploadInitSchema = z.object({
  prefix: prefixSchema,
  name: z.string().min(1).max(255),
  mime: z.string().min(1).max(255),
  size_bytes: z.preprocess((v) => (typeof v === "bigint" ? Number(v) : v), z.number().int().min(0)),
});
const objectUuidSchema = z.object({ object_uuid: z.string().uuid() });
const versionUuidSchema = z.object({ version_uuid: z.string().uuid() });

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
    openapi: {
      summary: "Mint an upload ticket inside the personal space",
      description:
        "Composes the object key from the current folder prefix and pins the caller's ownership on the ticket — the anonymous byte leg lands the object with the correct owner without ever learning who it is. Returns the single-use upload URL.",
      tags: ["files"],
    },
    body: (raw) => uploadInitSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof uploadInitSchema>;
      return filesBrowserService.uploadInit(userUuid, ctx.user?.org_uuid ?? null, input, `user:${userUuid}`);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_download_init",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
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
      return filesBrowserService.downloadInit(userUuid, ctx.user?.org_uuid ?? null, input.object_uuid, `user:${userUuid}`);
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/files_delete",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Delete an owned object",
      description:
        "Owner-scoped soft delete. Byte lifecycle (purge, retention windows) is the object-lifecycle lane's perimeter, never reimplemented here.",
      tags: ["files"],
    },
    body: (raw) => objectUuidSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = callerUuid(ctx);
      const input = ctx.body as z.infer<typeof objectUuidSchema>;
      return filesBrowserService.deleteObject(userUuid, ctx.user?.org_uuid ?? null, input.object_uuid, `user:${userUuid}`);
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
      return filesBrowserService.listVersions(userUuid, ctx.user?.org_uuid ?? null, input.object_uuid, `user:${userUuid}`);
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
      return filesBrowserService.downloadVersionInit(userUuid, ctx.user?.org_uuid ?? null, input.version_uuid, `user:${userUuid}`);
    },
  },
];
