/**
 * Byte-path action routes — the ticketed upload/download surface (T3 contract).
 * Controllers are thin: auth + validation come from the factory, ONE service
 * call per handler, transport response only. BytepathError carries `status` +
 * `internal_code` — the SDK error mapper turns it into the exact RFC 7807 response.
 */
import { z } from "zod";
import type { RpcRoute } from "@primebrick/sdk";
import { Permission, logger, currentServiceCode } from "@primebrick/sdk";
import { bytepathService, BytepathError } from "../../services/bytepath.js";
import { filesSharingService } from "../../services/files-sharing.js";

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
      const r = await bytepathService.initUpload(ctx.body as z.infer<typeof uploadInitSchema>, actor, ctx.user?.org_uuid ?? null, ownerUserUuid, ctx.user?.team_uuids ?? []);
      return {
        upload_url: `/svc/${currentServiceCode()}/api/v1/actions/upload_object?ticket=${r.ticket}`,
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
    method: "PUT",
    path: "/api/v1/actions/upload_part",
    auth: "public",
    traffic: { ip_only: true },
    body_format: "binary",
    openapi: {
      summary: "Upload one part of a multipart session",
      description:
        "R7.2 browser multipart byte leg: public-but-capability-required — the upload_id IS the capability (256-bit random, TTL-bound, scoped to the one session). Body is the raw part bytes, bounded by the server-declared slice size: the proxy buffers ONE part at a time, so memory stays constant whatever the file size. Returns the part etag (sha256 hex) the complete call must echo.",
      tags: ["avalon-bytepath"],
    },
    body: (raw) => {
      if (!Buffer.isBuffer(raw) || raw.length === 0) {
        throw new Error("binary body required — raw part bytes");
      }
      return raw;
    },
    handler: async (ctx) => {
      const uploadId = ctx.query.get("upload_id") ?? "";
      if (!uploadId) {
        throw new BytepathError(403, "UPLOAD_ID_REQUIRED", "query parameter 'upload_id' is required");
      }
      const partRaw = ctx.query.get("part") ?? "";
      const partNumber = Number.parseInt(partRaw, 10);
      if (!Number.isInteger(partNumber) || partNumber < 1) {
        throw new BytepathError(422, "PART_NUMBER_REQUIRED", "query parameter 'part' must be a positive integer");
      }
      return bytepathService.performUploadPart(uploadId, partNumber, ctx.body as unknown as Buffer);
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
      const r = await bytepathService.initDownload(input.object_uuid, actor, orgUuid, undefined, ctx.user?.team_uuids ?? []);
      return {
        download_url: `/svc/${currentServiceCode()}/api/v1/actions/download_object?ticket=${r.ticket}`,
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
      // explorer read-only preview (ratifiche 2026-12-31): the inline
      // disposition is honored ONLY for browser-sandboxed renderable types.
      // Arbitrary active mimes served inline (html/svg as documents) would be
      // a stored-XSS vector inside the product origin — the whitelist exists
      // for exactly that reason. v1: application/pdf alone — the consumer is
      // the browser's own isolated pdf viewer inside an iframe, never active
      // content. Images/video/audio render through dedicated elements that
      // ignore Content-Disposition by construction; office/text/csv bytes
      // travel through fetch()+ArrayBuffer and are never executed.
      const INLINE_DISPOSITION_MIMES = new Set(["application/pdf"]);
      const wantsInline = ctx.query.get("disposition") === "inline" && INLINE_DISPOSITION_MIMES.has(r.mime);
      const disposition = wantsInline ? "inline" : "attachment";
      ctx.res.writeHead(200, {
        "Content-Type": r.mime,
        "Content-Length": r.bytes.length,
        "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(r.key.split("/").pop() ?? "download")}`,
      });
      ctx.res.end(r.bytes);
    },
  },
  {
    method: "GET",
    path: "/api/v1/actions/share_download",
    auth: "public",
    traffic: { ip_only: true },
    openapi: {
      summary: "Anonymous share-link download — the token IS the capability",
      description:
        "The authorized anonymous perimeter (F3 ratifica): no account, no cookie — possession of the 256-bit token is the whole authority. Every refusal is the same 404 shape (unknown/expired/revoked/consumed indistinguishable). The scan-clean serving gate applies fail-closed. Bytes stream in chunks with backpressure so the burn-after-first-read stamp counts ONLY a completed delivery — an interrupted transfer never burns the link.",
      tags: ["avalon-sharing"],
    },
    handler: async (ctx) => {
      const token = ctx.query.get("token") ?? "";
      if (!token) {
        throw new BytepathError(404, "SHARE_LINK_INVALID", "share link is unknown, expired, revoked, or consumed");
      }
      const r = await filesSharingService.performShareDownload(token);
      ctx.res.writeHead(200, {
        "Content-Type": r.mime,
        "Content-Length": r.bytes.length,
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(r.name)}`,
      });
      // chunked delivery with backpressure: completion is a transport fact.
      // The completion stamp (use_count, burn consumed_at) fires ONLY when
      // every byte has been handed off — a client abort surfacing as a
      // mid-loop 'close' skips the count entirely (ratifica Q3=A).
      const CHUNK = 64 * 1024;
      let completed = true;
      try {
        for (let off = 0; off < r.bytes.length; off += CHUNK) {
          if (ctx.res.writableEnded || ctx.res.destroyed) { completed = false; break; }
          const slice = r.bytes.subarray(off, Math.min(off + CHUNK, r.bytes.length));
          const canContinue = ctx.res.write(slice);
          if (!canContinue) {
            await new Promise<void>((resolve, reject) => {
              const onDrain = () => { cleanup(); resolve(); };
              const onClose = () => { cleanup(); reject(new Error("client-closed")); };
              const cleanup = () => {
                ctx.res.off("drain", onDrain);
                ctx.res.off("close", onClose);
              };
              ctx.res.once("drain", onDrain);
              ctx.res.once("close", onClose);
            }).catch(() => { completed = false; });
            if (!completed) break;
          }
        }
      } catch {
        completed = false;
      }
      if (!ctx.res.writableEnded && !ctx.res.destroyed) {
        ctx.res.end();
      } else {
        completed = false;
      }
      if (completed) {
        // fire-and-forget — the stamp must never hold the response hostage
        filesSharingService.recordShareDownloadCompletion(r.link_uuid).catch(() => {});
      }
    },
  },
];
