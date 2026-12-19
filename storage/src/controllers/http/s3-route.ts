/**
 * S3-compatible HTTP surface — the wire protocol is XML and SigV4, never the
 * platform JSON/RFC 7807 shape. Routes are `auth: "public"` because there is
 * no platform session: the credential IS the authentication, verified
 * fail-closed inside (s3surface.authenticate) before any operation runs.
 *
 * Every response is hand-written to ctx.res: the factory JSON envelope would
 * be a protocol violation — the AWS SDK parses XML or nothing.
 */
import type { RpcRoute } from "@primebrick/sdk";
import { s3surface, S3Error, type S3AuthContext } from "../../services/s3surface.js";

function xmlEscape(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function writeXmlError(res: import("node:http").ServerResponse, status: number, code: string, message: string, resource: string): void {
  const body =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Error><Code>${xmlEscape(code)}</Code><Message>${xmlEscape(message)}</Message>` +
    `<Resource>${xmlEscape(resource)}</Resource></Error>`;
  if (!res.headersSent) {
    res.writeHead(status, { "Content-Type": "application/xml", "Content-Length": Buffer.byteLength(body) });
  }
  res.end(body);
}

/** The one funnel: extract raw wire material, authenticate, run the operation,
 *  translate every failure into the S3 error protocol. */
async function s3Guard<T>(
  ctx: { req: import("node:http").IncomingMessage; res: import("node:http").ServerResponse },
  operation: (auth: S3AuthContext) => Promise<T>,
): Promise<T | null> {
  const url = ctx.req.url ?? "/";
  const q = url.indexOf("?");
  const rawPath = q === -1 ? url : url.slice(0, q);
  const rawQuery = q === -1 ? "" : url.slice(q + 1);
  try {
    const auth = await s3surface.authenticate({
      method: ctx.req.method ?? "GET",
      rawPath,
      rawQuery,
      headers: ctx.req.headers as Record<string, string | string[] | undefined>,
    });
    return await operation(auth);
  } catch (err) {
    if (err instanceof S3Error) {
      writeXmlError(ctx.res, err.status, err.s3Code, err.message, rawPath);
    } else {
      const e = err as Error & { status?: number; internal_code?: string };
      // Pipeline errors (scan rejections, caps, conflicts) surface as the
      // closest S3 vocabulary — never swallowed, never a platform JSON shape.
      const status = typeof e.status === "number" ? e.status : 500;
      const code = status === 409 ? "OperationAborted" : status === 413 ? "EntityTooLarge" : status === 422 ? "InvalidArgument" : "InternalError";
      writeXmlError(ctx.res, status, code, e.message ?? "internal error", rawPath);
    }
    return null;
  }
}

function keyOf(ctx: { params: Record<string, string> }): string {
  return ctx.params["key"] ?? ctx.params["key*"] ?? "";
}


/** Bucket-level listing — shared by the bare-bucket route AND the object
 *  route with an empty key: the AWS SDK ListObjectsV2 hits `/s3/{bucket}/`
 *  WITH trailing slash (empirically captured), which the anchored bare-bucket
 *  pattern can never match — the object wildcard route is what catches it. */
async function writeListResult(
  ctx: { req: import("node:http").IncomingMessage; res: import("node:http").ServerResponse; query: URLSearchParams },
  auth: S3AuthContext,
  bucket: string,
): Promise<null> {
  const prefix = ctx.query.get("prefix") ?? "";
  const maxKeys = Number(ctx.query.get("max-keys") ?? "1000");
  const rows = await s3surface.listObjects(auth, bucket, prefix, maxKeys);
  const contents = rows
    .map(
      (r) =>
        `<Contents><Key>${xmlEscape(r.key)}</Key>` +
        `<LastModified>${r.last_modified instanceof Date ? r.last_modified.toISOString() : xmlEscape(String(r.last_modified ?? ""))}</LastModified>` +
        `<ETag>&quot;${xmlEscape(r.sha256)}&quot;</ETag><Size>${r.size.toString()}</Size><StorageClass>STANDARD</StorageClass></Contents>`,
    )
    .join("");
  const body =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
    `<Name>${xmlEscape(bucket)}</Name><Prefix>${xmlEscape(prefix)}</Prefix><MaxKeys>${maxKeys}</MaxKeys>` +
    `<KeyCount>${rows.length}</KeyCount><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`;
  ctx.res.writeHead(200, { "Content-Type": "application/xml", "Content-Length": Buffer.byteLength(body) });
  ctx.res.end(body);
  return null;
}

/** Parse the CompleteMultipartUpload XML body — a flat controlled vocabulary
 *  (`<Part><PartNumber/><ETag/></Part>` blocks in any tag order). Extraction is
 *  block-scoped, never whole-document regex: each Part block yields its own
 *  pair. ETag quotes are XML-escaped wire noise — stripped after unescape. */
function parseCompleteXml(xml: string): Array<{ part_number: number; etag: string }> {
  const out: Array<{ part_number: number; etag: string }> = [];
  const blocks = xml.split(/<\/?Part>/i);
  for (const block of blocks) {
    const numMatch = /<PartNumber>\s*(\d+)\s*<\/PartNumber>/i.exec(block);
    const etagMatch = /<ETag>\s*([^<]+?)\s*<\/ETag>/i.exec(block);
    if (numMatch && etagMatch) {
      out.push({ part_number: Number.parseInt(numMatch[1], 10), etag: etagMatch[1].replace(/&quot;/g, '"').replace(/^"|"$/g, "") });
    }
  }
  return out;
}

export const s3SurfaceRoutes: RpcRoute[] = [
  {
    method: "PUT",
    path: "/s3/:bucket/:key*",
    auth: "public",
    traffic: { ip_only: true },
    body_format: "binary",
    openapi: {
      summary: "S3 PutObject / UploadPart — SigV4-authenticated machine upload",
      description: "Bytes funnel through the SAME L1/L2 ingest pipeline as the ticket path; with partNumber+uploadId query the op is UploadPart (multipart staging), otherwise PutObject. The credential requires storage.upload and namespace scoping applies.",
      tags: ["storage-s3"],
    },
    body: (raw) => {
      if (!Buffer.isBuffer(raw)) throw new S3Error(400, "InvalidRequest", "body must be raw bytes");
      return raw;
    },
    handler: async (ctx) => {
      const bucket = ctx.params["bucket"];
      const key = keyOf(ctx);
      await s3Guard(ctx, async (auth) => {
        // Multipart disambiguation — the wire shape decides the operation,
        // exactly like real S3: partNumber+uploadId query = UploadPart.
        const uploadId = ctx.query.get("uploadId");
        const partNumber = ctx.query.get("partNumber");
        if (uploadId && partNumber) {
          const r = await s3surface.uploadPart(auth, bucket, key, uploadId, Number.parseInt(partNumber, 10), ctx.body as Buffer);
          ctx.res.writeHead(200, { ETag: `"${r.etag}"`, "Content-Length": 0 });
          ctx.res.end();
          return null;
        }
        const r = await s3surface.putObject(auth, bucket, key, ctx.body as Buffer);
        ctx.res.writeHead(200, { ETag: `"${r.sha256}"`, "Content-Length": 0 });
        ctx.res.end();
        return null;
      });
    },
  },
  {
    method: "POST",
    path: "/s3/:bucket/:key*",
    auth: "public",
    traffic: { ip_only: true },
    body_format: "binary",
    openapi: {
      summary: "S3 CreateMultipartUpload / CompleteMultipartUpload",
      description: "Query dispatch: `?uploads` initiates a multipart session; `?uploadId` completes it — the assembled bytes pass the same L1/L2 gates as PutObject before any metadata row exists.",
      tags: ["storage-s3"],
    },
    body: (raw) => (Buffer.isBuffer(raw) ? raw : Buffer.alloc(0)),
    handler: async (ctx) => {
      const bucket = ctx.params["bucket"];
      const key = keyOf(ctx);
      await s3Guard(ctx, async (auth) => {
        if (ctx.query.has("uploads")) {
          const r = await s3surface.createMultipartUpload(auth, bucket, key);
          const body =
            `<?xml version="1.0" encoding="UTF-8"?>` +
            `<InitiateMultipartUploadResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
            `<Bucket>${xmlEscape(bucket)}</Bucket><Key>${xmlEscape(key)}</Key><UploadId>${xmlEscape(r.uploadId)}</UploadId></InitiateMultipartUploadResult>`;
          ctx.res.writeHead(200, { "Content-Type": "application/xml", "Content-Length": Buffer.byteLength(body) });
          ctx.res.end(body);
          return null;
        }
        const uploadId = ctx.query.get("uploadId");
        if (uploadId) {
          const requestedParts = parseCompleteXml((ctx.body as Buffer).toString("utf8"));
          const r = await s3surface.completeMultipartUpload(auth, bucket, key, uploadId, requestedParts);
          const body =
            `<?xml version="1.0" encoding="UTF-8"?>` +
            `<CompleteMultipartUploadResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
            `<Location>${xmlEscape(`/s3/${bucket}/${key}`)}</Location><Bucket>${xmlEscape(bucket)}</Bucket><Key>${xmlEscape(key)}</Key>` +
            `<ETag>&quot;${xmlEscape(r.sha256)}&quot;</ETag></CompleteMultipartUploadResult>`;
          ctx.res.writeHead(200, { "Content-Type": "application/xml", "Content-Length": Buffer.byteLength(body) });
          ctx.res.end(body);
          return null;
        }
        throw new S3Error(400, "InvalidRequest", "POST on an object key requires the uploads or uploadId query");
      });
    },
  },
  {
    method: "GET",
    path: "/s3/:bucket/:key*",
    auth: "public",
    openapi: {
      summary: "S3 GetObject / ListParts — byte-exact download through the serving gate",
      description: "Only scan_state=clean bytes are ever served — the fail-closed gate is identical to the ticket path. With uploadId query the op is ListParts (multipart session inspection).",
      tags: ["storage-s3"],
    },
    handler: async (ctx) => {
      const bucket = ctx.params["bucket"];
      const key = keyOf(ctx);
      await s3Guard(ctx, async (auth) => {
        // Bucket-level dispatch: an empty key IS a bucket listing request —
        // the SDK's ListObjectsV2 trailing-slash shape lands here by path
        // structure, exactly like real S3 routing semantics.
        if (key === "") return writeListResult(ctx, auth, bucket);
        const uploadId = ctx.query.get("uploadId");
        if (uploadId) {
          const parts = await s3surface.listParts(auth, bucket, key, uploadId);
          const partXml = parts
            .map(
              (p) =>
                `<Part><PartNumber>${p.part_number}</PartNumber>` +
                `<ETag>&quot;${xmlEscape(p.etag)}&quot;</ETag><Size>${p.size_bytes}</Size></Part>`,
            )
            .join("");
          const body =
            `<?xml version="1.0" encoding="UTF-8"?>` +
            `<ListPartsResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
            `<Bucket>${xmlEscape(bucket)}</Bucket><Key>${xmlEscape(key)}</Key><UploadId>${xmlEscape(uploadId)}</UploadId>${partXml}</ListPartsResult>`;
          ctx.res.writeHead(200, { "Content-Type": "application/xml", "Content-Length": Buffer.byteLength(body) });
          ctx.res.end(body);
          return null;
        }
        const r = await s3surface.getObject(auth, bucket, key);
        ctx.res.writeHead(200, {
          "Content-Type": r.mime,
          "Content-Length": r.bytes.length,
          ETag: `"${r.sha256}"`,
        });
        ctx.res.end(r.bytes);
        return null;
      });
    },
  },
  {
    method: "HEAD",
    path: "/s3/:bucket/:key*",
    auth: "public",
    openapi: {
      summary: "S3 HeadObject — metadata headers only",
      description: "Same lookup and serving gate as GetObject; headers carry size, type, ETag.",
      tags: ["storage-s3"],
    },
    handler: async (ctx) => {
      const bucket = ctx.params["bucket"];
      const key = keyOf(ctx);
      await s3Guard(ctx, async (auth) => {
        const r = await s3surface.headObject(auth, bucket, key);
        ctx.res.writeHead(200, {
          "Content-Type": r.mime,
          "Content-Length": r.size.toString(),
          ETag: `"${r.sha256}"`,
        });
        ctx.res.end();
        return null;
      });
    },
  },
  {
    method: "DELETE",
    path: "/s3/:bucket/:key*",
    auth: "public",
    traffic: { ip_only: true },
    openapi: {
      summary: "S3 DeleteObject / AbortMultipartUpload — governed delete through the credential grants",
      description: "Requires storage.delete on the credential; S3 idempotent-delete semantics for missing keys. With uploadId query the op is AbortMultipartUpload (storage.upload) — staged parts are dropped, no object ever exists.",
      tags: ["storage-s3"],
    },
    handler: async (ctx) => {
      const bucket = ctx.params["bucket"];
      const key = keyOf(ctx);
      await s3Guard(ctx, async (auth) => {
        const uploadId = ctx.query.get("uploadId");
        if (uploadId) {
          await s3surface.abortMultipartUpload(auth, bucket, key, uploadId);
          ctx.res.writeHead(204);
          ctx.res.end();
          return null;
        }
        await s3surface.deleteObject(auth, bucket, key);
        ctx.res.writeHead(204);
        ctx.res.end();
        return null;
      });
    },
  },
  {
    method: "GET",
    path: "/s3/:bucket",
    auth: "public",
    openapi: {
      summary: "S3 ListObjectsV2 — bucket = namespace code",
      description: "Lists objects of the namespace the credential may touch; requires storage.download.",
      tags: ["storage-s3"],
    },
    handler: async (ctx) => {
      const bucket = ctx.params["bucket"];
      await s3Guard(ctx, async (auth) => writeListResult(ctx, auth, bucket));
    },
  },
];
