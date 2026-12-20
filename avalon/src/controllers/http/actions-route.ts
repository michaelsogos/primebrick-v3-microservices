/**
 * Byte-path action routes — the ticketed upload/download surface (T3 contract).
 * Controllers are thin: auth + validation come from the factory, ONE service
 * call per handler, transport response only. BytepathError carries `status` +
 * `internal_code` — the SDK error mapper turns it into the exact RFC 7807 response.
 */
import { z } from "zod";
import type { RpcRoute } from "@primebrick/sdk";
import { Permission, logger } from "@primebrick/sdk";
import { bytepathService, BytepathError } from "../../services/bytepath.js";

const uploadInitSchema = z.object({
  namespace_uuid: z.string().uuid(),
  key: z.string().min(1).max(1024),
  mime: z.string().min(1).max(255),
  // ext-json contract: every wire integer arrives as bigint (ext-json.mdx).
  // Documented preprocess pattern — strictness preserved, number at consumption.
  size_bytes: z.preprocess((v) => (typeof v === "bigint" ? Number(v) : v), z.number().int().min(0)),
});

const downloadInitSchema = z.object({
  object_uuid: z.string().uuid(),
});

export const bytepathActionRoutes: RpcRoute[] = [
  {
    method: "POST",
    path: "/api/v1/actions/create_presigned_upload_url",
    permissions: [Permission.AVALON_UPLOAD],
    openapi: {
      summary: "Mint a single-use upload ticket",
      description:
        "Validates namespace state, key sanity, and the size cap, then mints a short-lived single-use upload ticket. The ticket — never S3 credentials — is the capability.",
      tags: ["avalon-bytepath"],
    },
    body: (raw) => uploadInitSchema.parse(raw),
    handler: async (ctx) => {
      const actor = ctx.user?.id ?? "system";
      // Ownership pinning (S-GRANTS): a human caller owns what he drops — the
      // object would otherwise be born ownerless, readable by NOBODY except
      // through grants, including the person who created it. Machine/system
      // callers pin NULL — a machine upload has no human owner.
      const ownerUserUuid = ctx.user?.id && !ctx.user?.isSystem ? ctx.user.id : null;
      const r = await bytepathService.initUpload(ctx.body as z.infer<typeof uploadInitSchema>, actor, ctx.user?.org_uuid ?? null, ownerUserUuid);
      return {
        upload_url: `/svc/avalon/api/v1/actions/upload_object?ticket=${r.ticket}`,
        ticket: r.ticket,
        expires_at: r.expires_at.toISOString(),
      };
    },
  },
  {
    method: "PUT",
    path: "/api/v1/actions/upload_object",
    auth: "public",
    traffic: { ip_only: true },
    body_format: "binary",
    openapi: {
      summary: "Upload object bytes against a ticket",
      description:
        "Public-but-ticket-required endpoint: the query-ticket IS the capability. Body is raw bytes (application/octet-stream), buffered byte-exact. Runs sync L1/L2 scan gates before metadata commit.",
      tags: ["avalon-bytepath"],
    },
    body: (raw) => {
      if (!Buffer.isBuffer(raw) || raw.length === 0) {
        throw new Error("binary body required — raw object bytes");
      }
      return raw;
    },
    handler: async (ctx) => {
      const ticket = ctx.query.get("ticket") ?? "";
      if (!ticket) {
        throw new BytepathError(403, "TICKET_REQUIRED", "query parameter 'ticket' is required");
      }
      const r = await bytepathService.performUpload(ticket, ctx.body as unknown as Buffer, ctx.user?.org_uuid ?? null);
      return { object_uuid: r.object_uuid, version_uuid: r.version_uuid, scan_state: r.scan_state };
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/create_presigned_download_url",
    permissions: [Permission.AVALON_DOWNLOAD],
    openapi: {
      summary: "Mint a single-use download ticket",
      description:
        "Checks object ACL (tenant scoping) and the fail-closed serving gate — only scan_state 'clean' may be served, no admin override — then mints a short-lived single-use download ticket.",
      tags: ["avalon-bytepath"],
    },
    body: (raw) => downloadInitSchema.parse(raw),
    handler: async (ctx) => {
      const actor = ctx.user?.id ?? "system";
      const orgUuid = ctx.user?.org_uuid ?? null;
      const input = ctx.body as z.infer<typeof downloadInitSchema>;
      const r = await bytepathService.initDownload(input.object_uuid, actor, orgUuid);
      return {
        download_url: `/svc/avalon/api/v1/actions/download_object?ticket=${r.ticket}`,
        ticket: r.ticket,
        expires_at: r.expires_at.toISOString(),
      };
    },
  },
  {
    method: "GET",
    path: "/api/v1/actions/download_object",
    auth: "public",
    traffic: { ip_only: true },
    openapi: {
      summary: "Download object bytes against a ticket",
      description:
        "Public-but-ticket-required endpoint: consumes the single-use ticket, re-checks the serving gate (TOCTOU), and streams the bytes byte-exact with the object's content type.",
      tags: ["avalon-bytepath"],
    },
    handler: async (ctx) => {
      const ticket = ctx.query.get("ticket") ?? "";
      if (!ticket) {
        throw new BytepathError(403, "TICKET_REQUIRED", "query parameter 'ticket' is required");
      }
      const r = await bytepathService.performDownload(ticket);
      ctx.res.writeHead(200, {
        "Content-Type": r.mime,
        "Content-Length": r.bytes.length,
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(r.key.split("/").pop() ?? "download")}`,
      });
      ctx.res.end(r.bytes);
    },
  },
];
