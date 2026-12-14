/**
 * bytepath — ticketed upload/download business logic (S4.3 byte-path core).
 * Transport-free: controllers adapt HTTP, this module owns the rules.
 *
 * Contract anchors (T3 storage-contract.json):
 * - bytes flow ONLY through the service — clients never touch SeaweedFS
 * - ticket = the capability: sha256-hashed at rest, single-use, TTL-bound
 * - staging ingest bucket → scan gates → private bucket; serving fail-closed
 * - L1 hash reputation + L2 structural are SYNC pre-commit gates;
 *   L3 ClamAV is async post-commit (S4.5) — dev runs with L3 disabled,
 *   so a version whose sync gates pass completes the scan pipeline clean.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Pool } from "pg";
import { getDal } from "../db/dal.js";
import { s3PutObject, s3GetObject, s3DeleteObject, type S3ClientConfig } from "./seaweed-client.js";

export class BytepathError extends Error {
  /** Machine code surfaced in the RFC 7807 body — the http-server fallthrough
   *  maps any error carrying `internal_code` to its declared `status`. */
  readonly internal_code: string;
  constructor(
    public status: number,
    internalCode: string,
    message: string,
  ) {
    super(message);
    this.name = "BytepathError";
    this.internal_code = internalCode;
  }
}

const BUCKET_INGEST = "primebrick-ingest";
const BUCKET_PRIVATE = "primebrick-private";

function pool(): Pool {
  return getDal().getPool();
}

function s3Config(): S3ClientConfig {
  return {
    endpoint: process.env.SEAWEEDFS_S3_ENDPOINT ?? "http://localhost:8333",
    accessKey: process.env.SEAWEEDFS_S3_ACCESS_KEY ?? "primebrick",
    secretKey: process.env.SEAWEEDFS_S3_SECRET_KEY ?? "primebrick-dev-secret",
  };
}

async function configValue(key: string): Promise<string | null> {
  const r = await pool().query(`SELECT value FROM storage.config_entries WHERE key = $1`, [key]);
  return r.rows[0]?.value ?? null;
}

async function configInt(key: string, fallback: number): Promise<number> {
  const v = await configValue(key);
  const n = v == null ? NaN : Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

// --- tickets ----------------------------------------------------------------

export interface TicketRow {
  uuid: string;
  operation: string;
  namespace_uuid: string | null;
  object_uuid: string | null;
  object_version_uuid: string | null;
  upload_key: string | null;
  max_uses: number;
  use_count: number;
  expires_at: Date;
}

/** Mint a ticket — returns the cleartext token (shown once, never stored). */
export async function mintTicket(opts: {
  operation: "upload" | "download";
  namespace_uuid: string;
  object_uuid?: string | null;
  object_version_uuid?: string | null;
  upload_key?: string | null;
  size_bytes?: number | null;
  mime?: string | null;
  actor: string;
  ttlKey: string;
  ttlFallbackSec: number;
}): Promise<{ token: string; expires_at: Date }> {
  const token = randomBytes(32).toString("hex");
  const hash = sha256Hex(Buffer.from(token, "utf8"));
  const ttlSec = await configInt(opts.ttlKey, opts.ttlFallbackSec);
  const expires = new Date(Date.now() + ttlSec * 1000);
  await pool().query(
    `INSERT INTO storage.access_tickets
       (token_hash, operation, namespace_uuid, object_uuid, object_version_uuid, upload_key, max_uses, use_count, expires_at, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,1,0,$7,$8)`,
    [hash, opts.operation, opts.namespace_uuid, opts.object_uuid ?? null, opts.object_version_uuid ?? null, opts.upload_key ?? null, expires, opts.actor],
  );
  return { token, expires_at: expires };
}

/**
 * Consume a ticket atomically — the single-use guarantee lives in ONE UPDATE:
 * concurrent doubles race on use_count and exactly one wins. Returns null on
 * any failure (unknown, expired, exhausted, wrong operation).
 */
export async function consumeTicket(token: string, operation: string): Promise<TicketRow | null> {
  const hash = sha256Hex(Buffer.from(token, "utf8"));
  const r = await pool().query(
    `UPDATE storage.access_tickets
        SET use_count = use_count + 1,
            consumed_at = CASE WHEN use_count + 1 >= max_uses THEN clock_timestamp() ELSE consumed_at END
      WHERE token_hash = $1
        AND operation = $2
        AND use_count < max_uses
        AND expires_at > clock_timestamp()
        AND deleted_at IS NULL
      RETURNING uuid, operation, namespace_uuid, object_uuid, object_version_uuid, upload_key, max_uses, use_count, expires_at`,
    [hash, operation],
  );
  return (r.rows[0] as TicketRow | undefined) ?? null;
}

// --- scan gates (sync L1 + L2) ----------------------------------------------

/** L1 hash reputation — known-bad sha256 lookup against the threat intel store. */
async function l1HashReputation(digest: string): Promise<{ pass: boolean; detail: string }> {
  const r = await pool().query(`SELECT 1 FROM storage.threat_intel_hashes WHERE sha256 = $1`, [digest]);
  return r.rowCount && r.rowCount > 0
    ? { pass: false, detail: "sha256 matches threat intelligence feed" }
    : { pass: true, detail: "no hash reputation hit" };
}

/** L2 structural validation — v1: executable magic bytes are rejected outright. */
function l2Structural(bytes: Buffer): { pass: boolean; detail: string } {
  if (bytes.length >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a) return { pass: false, detail: "PE/COFF executable magic (MZ)" };
  if (bytes.length >= 4 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return { pass: false, detail: "ELF executable magic" };
  if (bytes.length >= 4) {
    const b0 = bytes[0], b1 = bytes[1], b2 = bytes[2], b3 = bytes[3];
    if ((b0 === 0xfe && b1 === 0xed && b2 === 0xfa && (b3 === 0xce || b3 === 0xcf)) || ((b0 === 0xce || b0 === 0xcf) && b1 === 0xfa && b2 === 0xed && b3 === 0xfe)) {
      return { pass: false, detail: "Mach-O executable magic" };
    }
  }
  if (bytes.length >= 2 && bytes[0] === 0x23 && bytes[1] === 0x21) return { pass: false, detail: "shebang script magic (#!)" };
  return { pass: true, detail: "no dangerous structural signature" };
}

// --- upload pipeline ----------------------------------------------------------

export interface UploadInitInput {
  namespace_uuid: string;
  key: string;
  mime: string;
  size_bytes: number;
}

/** create_presigned_upload_url business logic — validates and mints. */
export async function initUpload(input: UploadInitInput, actor: string): Promise<{ ticket: string; expires_at: Date }> {
  if (!input.key || input.key.length === 0 || input.key.length > 1024 || input.key.includes("..")) {
    throw new BytepathError(422, "INVALID_OBJECT_KEY", "object key must be 1-1024 chars without path traversal");
  }
  const maxBytes = await configInt("max_upload_bytes", 64 * 1024 * 1024);
  if (!Number.isFinite(input.size_bytes) || input.size_bytes < 0 || input.size_bytes > maxBytes) {
    throw new BytepathError(413, "UPLOAD_SIZE_EXCEEDS_CAP", `size_bytes exceeds max_upload_bytes (${maxBytes})`);
  }
  const ns = await pool().query(
    `SELECT uuid FROM storage.namespaces WHERE uuid = $1 AND status = 'active' AND deleted_at IS NULL`,
    [input.namespace_uuid],
  );
  if (ns.rowCount === 0) throw new BytepathError(404, "NAMESPACE_NOT_FOUND", "namespace not found or not active");
  const minted = await mintTicket({
    operation: "upload",
    namespace_uuid: input.namespace_uuid,
    upload_key: input.key,
    size_bytes: input.size_bytes,
    mime: input.mime,
    actor,
    ttlKey: "upload_ticket_ttl_seconds",
    ttlFallbackSec: 900,
  });
  return { ticket: minted.token, expires_at: minted.expires_at };
}

/** upload_object business logic — the full ingest pipeline. */
export async function performUpload(ticketToken: string, bytes: Buffer): Promise<{ object_uuid: string; version_uuid: string; scan_state: string }> {
  const ticket = await consumeTicket(ticketToken, "upload");
  if (!ticket || !ticket.upload_key) {
    throw new BytepathError(403, "TICKET_INVALID", "upload ticket is unknown, expired, exhausted, or wrong-operation");
  }
  const maxBytes = await configInt("max_upload_bytes", 64 * 1024 * 1024);
  if (bytes.length > maxBytes) {
    throw new BytepathError(413, "UPLOAD_SIZE_EXCEEDS_CAP", `body exceeds max_upload_bytes (${maxBytes})`);
  }
  const digest = sha256Hex(bytes);

  // L1 — hash reputation (sync pre-commit gate)
  const l1 = await l1HashReputation(digest);
  if (!l1.pass) throw new BytepathError(422, "SCAN_L1_REJECTED", `L1 hash reputation rejected the upload: ${l1.detail}`);

  // L2 — structural validation (sync pre-commit gate)
  const l2 = l2Structural(bytes);
  if (!l2.pass) throw new BytepathError(422, "SCAN_L2_REJECTED", `L2 structural validation rejected the upload: ${l2.detail}`);

  // Metadata commit: object + version in one transaction; scan resolves clean
  // when L3 is disabled (dev reality — no clamd until S4.5), pending otherwise.
  const l3Enabled = (await configValue("scan_l3_clamav_enabled")) === "true";
  const scanState = l3Enabled ? "pending" : "clean";
  const mime = "application/octet-stream";
  const client = await pool().connect();
  let objectUuid: string;
  let versionUuid: string;
  try {
    await client.query("BEGIN");
    const dup = await client.query(
      `SELECT uuid FROM storage.objects WHERE namespace_uuid = $1 AND key = $2 AND deleted_at IS NULL`,
      [ticket.namespace_uuid, ticket.upload_key],
    );
    if (dup.rowCount && dup.rowCount > 0) {
      throw new BytepathError(409, "OBJECT_KEY_CONFLICT", "an object with this key already exists in the namespace (versioning lands with the explorer slice)");
    }
    const obj = await client.query(
      `INSERT INTO storage.objects (namespace_uuid, key, mime, visibility, org_uuid, created_by)
       VALUES ($1, $2, $3, 'organization', NULL, $4)
       RETURNING uuid`,
      [ticket.namespace_uuid, ticket.upload_key, mime, ticket.namespace_uuid],
    );
    objectUuid = obj.rows[0].uuid as string;
    const versionSeq = 1;
    const physicalKey = `ns/${ticket.namespace_uuid}/obj/${objectUuid}/v/${versionSeq}/${digest}`;
    const ver = await client.query(
      `INSERT INTO storage.object_versions
         (object_uuid, version_seq, sha256, size_bytes, physical_bucket, physical_key, scan_state, scan_completed_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7, CASE WHEN $7 = 'clean' THEN clock_timestamp() ELSE NULL END, $8)
       RETURNING uuid`,
      [objectUuid, versionSeq, digest, bytes.length, BUCKET_PRIVATE, physicalKey, scanState, ticket.namespace_uuid],
    );
    versionUuid = ver.rows[0].uuid as string;
    await client.query(`UPDATE storage.objects SET current_version_uuid = $1 WHERE uuid = $2`, [versionUuid, objectUuid]);
    await client.query(
      `INSERT INTO storage.scan_events
         (object_uuid, object_version_uuid, layer, verdict, detail, created_by)
       VALUES ($1,$2,'l1_hash_reputation','pass',$3,$4), ($1,$2,'l2_structural','pass',$5,$4)`,
      [objectUuid, versionUuid, l1.detail, ticket.namespace_uuid, l2.detail],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();
    throw err;
  }
  client.release();

  // Physical bytes: staged in ingest, then promoted to private now that the
  // scan pipeline resolved (sync in dev). Ingest copy is deleted — quarantine
  // staging for L3-pending versions arrives with S4.5.
  const physicalKey = `ns/${ticket.namespace_uuid}/obj/${objectUuid}/v/1/${digest}`;
  const cfg = s3Config();
  try {
    await s3PutObject(cfg, BUCKET_INGEST, physicalKey, bytes, mime);
    await s3PutObject(cfg, BUCKET_PRIVATE, physicalKey, bytes, mime);
    await s3DeleteObject(cfg, BUCKET_INGEST, physicalKey);
  } catch (err) {
    throw new BytepathError(502, "OBJECT_STORE_WRITE_FAILED", `byte write to object store failed: ${(err as Error).message}`);
  }
  return { object_uuid: objectUuid!, version_uuid: versionUuid!, scan_state: scanState };
}

// --- download pipeline --------------------------------------------------------

/** create_presigned_download_url business logic — ACL + serving gate + mint. */
export async function initDownload(objectUuid: string, actor: string, actorOrgUuid: string | null): Promise<{ ticket: string; expires_at: Date }> {
  const r = await pool().query(
    `SELECT o.uuid, o.namespace_uuid, o.visibility, o.org_uuid, v.uuid AS version_uuid, v.scan_state
       FROM storage.objects o
       JOIN storage.object_versions v ON v.uuid = o.current_version_uuid
      WHERE o.uuid = $1 AND o.deleted_at IS NULL`,
    [objectUuid],
  );
  const row = r.rows[0];
  if (!row) throw new BytepathError(404, "OBJECT_NOT_FOUND", "object not found");
  // ACL v1: organization-visible rows are tenant-scoped — a row pinned to a
  // different org is never served. Grant evaluation lands with the explorer slice.
  if (row.org_uuid != null && actorOrgUuid != null && row.org_uuid !== actorOrgUuid) {
    throw new BytepathError(403, "ACL_DENIED", "object belongs to a different organization");
  }
  if (row.scan_state !== "clean") {
    throw new BytepathError(403, "SCAN_GATE_DENIED", `serving gate is fail-closed: scan_state is '${row.scan_state}', only 'clean' may be served`);
  }
  const minted = await mintTicket({
    operation: "download",
    namespace_uuid: row.namespace_uuid,
    object_uuid: objectUuid,
    object_version_uuid: row.version_uuid,
    actor,
    ttlKey: "download_ticket_ttl_seconds",
    ttlFallbackSec: 300,
  });
  return { ticket: minted.token, expires_at: minted.expires_at };
}

/** download_object business logic — ticket consume + serving re-check + bytes. */
export async function performDownload(ticketToken: string): Promise<{ bytes: Buffer; mime: string; key: string }> {
  const ticket = await consumeTicket(ticketToken, "download");
  if (!ticket || !ticket.object_version_uuid) {
    throw new BytepathError(403, "TICKET_INVALID", "download ticket is unknown, expired, exhausted, or wrong-operation");
  }
  const r = await pool().query(
    `SELECT v.physical_bucket, v.physical_key, v.scan_state, o.mime, o.key
       FROM storage.object_versions v
       JOIN storage.objects o ON o.uuid = v.object_uuid
      WHERE v.uuid = $1`,
    [ticket.object_version_uuid],
  );
  const row = r.rows[0];
  if (!row) throw new BytepathError(404, "VERSION_NOT_FOUND", "object version not found");
  // TOCTOU re-check: the serving gate never trusts the ticket's mint-time state.
  if (row.scan_state !== "clean") {
    throw new BytepathError(403, "SCAN_GATE_DENIED", `serving gate is fail-closed: scan_state is '${row.scan_state}'`);
  }
  const bytes = await s3GetObject(s3Config(), row.physical_bucket, row.physical_key);
  if (!bytes) throw new BytepathError(502, "OBJECT_STORE_READ_FAILED", "bytes missing from the object store");
  return { bytes, mime: row.mime, key: row.key };
}
