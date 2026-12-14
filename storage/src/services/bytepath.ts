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
 *
 * DAL doctrine: all persistence goes through the governed DomainService
 * doors — svc.list/create/update, svc.transaction for the metadata commit.
 * The single-use ticket guarantee is the platform's optimistic-lock
 * compare-and-set: exactly one concurrent consumer wins the version race,
 * the loser aborts with ERR01.
 */
import { createHash, randomBytes } from "node:crypto";
import { runWithSession } from "@primebrick/sdk";
import { DomainService, Filter } from "@primebrick/dal-pg";
import { actorSession } from "../db/entity-repo.js";
import { AccessTicketEntity } from "../domain/entities/access_ticket_entity.js";
import { ThreatIntelHashEntity } from "../domain/entities/threat_intel_hash_entity.js";
import {
  NamespacesService,
  ObjectsService,
  ObjectVersionsService,
  AccessTicketsService,
  ScanEventsService,
} from "../modules/catalog/services.js";
import { ConfigEntriesService } from "../modules/config-entries/config-entries.service.js";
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

/** Lookup-only service over the threat-intel store — internal scan infra. */
class ThreatIntelService extends DomainService<ThreatIntelHashEntity & Record<string, unknown>> {
  constructor() {
    super({ entity: ThreatIntelHashEntity, actor: () => "system:storage" } as never);
  }
}

const services = {
  namespaces: new NamespacesService(),
  objects: new ObjectsService(),
  versions: new ObjectVersionsService(),
  tickets: new AccessTicketsService(),
  scanEvents: new ScanEventsService(),
  config: new ConfigEntriesService(),
  threatIntel: new ThreatIntelService(),
};

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Actorless session wrapper — ticket flows are anonymous; the capability
 *  itself is the caller identity stamped into audit columns. */
function asTicketActor<T>(fn: () => Promise<T>): Promise<T> {
  return runWithSession(actorSession("ticket:bytepath"), fn);
}

async function configValue(key: string): Promise<string | null> {
  const r = await services.config.list({
    filters: [{ field: "key", op: "=", value: key }],
    page_size: 1,
  } as never);
  return (r.rows[0]?.value as string | undefined) ?? null;
}

async function configInt(key: string, fallback: number): Promise<number> {
  const v = await configValue(key);
  const n = v == null ? NaN : Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

async function s3Config(): Promise<S3ClientConfig> {
  const endpoint = await configValue("seaweedfs_endpoint");
  const accessKey = await configValue("seaweedfs_access_key");
  const secretKey = await configValue("seaweedfs_secret_key");
  if (!endpoint || !accessKey || !secretKey) {
    throw new BytepathError(500, "OBJECT_STORE_CONFIG_MISSING", "seaweedfs endpoint/credentials missing from config_entries");
  }
  return { endpoint, accessKey, secretKey };
}

// --- tickets ----------------------------------------------------------------

type TicketRow = {
  uuid: string;
  version: bigint;
  operation: string;
  namespace_uuid: string | null;
  object_uuid: string | null;
  object_version_uuid: string | null;
  upload_key: string | null;
  max_uses: number;
  use_count: number;
  expires_at: Date;
};

/** Mint a ticket — returns the cleartext token (shown once, never stored). */
export async function mintTicket(opts: {
  operation: "upload" | "download";
  namespace_uuid: string;
  object_uuid?: string | null;
  object_version_uuid?: string | null;
  upload_key?: string | null;
  actor: string;
  ttlKey: string;
  ttlFallbackSec: number;
}): Promise<{ token: string; expires_at: Date }> {
  const token = randomBytes(32).toString("hex");
  const hash = sha256Hex(Buffer.from(token, "utf8"));
  const ttlSec = await configInt(opts.ttlKey, opts.ttlFallbackSec);
  const expires = new Date(Date.now() + ttlSec * 1000);
  await runWithSession(actorSession(opts.actor), () =>
    services.tickets.create({
      token_hash: hash,
      operation: opts.operation,
      namespace_uuid: opts.namespace_uuid,
      object_uuid: opts.object_uuid ?? null,
      object_version_uuid: opts.object_version_uuid ?? null,
      upload_key: opts.upload_key ?? null,
      max_uses: 1,
      use_count: 0,
      expires_at: expires,
    } as never),
  );
  return { token, expires_at: expires };
}

/**
 * Consume a ticket — single-use is the platform optimistic-lock compare-and-set:
 * the update carries the read version, so exactly one concurrent consumer wins;
 * the loser aborts on ERR01 (version conflict) and the consume fails closed.
 */
export async function consumeTicket(token: string, operation: string): Promise<TicketRow | null> {
  const hash = sha256Hex(Buffer.from(token, "utf8"));
  return asTicketActor(async () => {
    const found = await services.tickets.list({
      filters: [{ field: "token_hash", op: "=", value: hash }],
      page_size: 1,
    } as never);
    const row = found.rows[0] as unknown as TicketRow | undefined;
    if (!row) return null;
    if (row.operation !== operation) return null;
    if (row.use_count >= row.max_uses) return null;
    if (new Date(row.expires_at).getTime() <= Date.now()) return null;
    try {
      await services.tickets.update(row.uuid, {
        version: row.version,
        use_count: row.use_count + 1,
        consumed_at: row.use_count + 1 >= row.max_uses ? new Date() : null,
      } as never);
    } catch {
      // ERR01 optimistic-lock conflict or any write failure → consume failed closed
      return null;
    }
    return row;
  });
}

// --- scan gates (sync L1 + L2) ----------------------------------------------

/** L1 hash reputation — known-bad sha256 lookup against the threat intel store. */
async function l1HashReputation(digest: string): Promise<{ pass: boolean; detail: string }> {
  const r = await services.threatIntel.list({
    filters: [{ field: "sha256", op: "=", value: digest }],
    page_size: 1,
  } as never);
  return r.rows.length > 0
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
  const ns = await services.namespaces.list({
    filters: [
      { field: "uuid", op: "=", value: input.namespace_uuid },
      { field: "status", op: "=", value: "active" },
    ],
    page_size: 1,
  } as never);
  if (ns.rows.length === 0) throw new BytepathError(404, "NAMESPACE_NOT_FOUND", "namespace not found or not active");
  const minted = await mintTicket({
    operation: "upload",
    namespace_uuid: input.namespace_uuid,
    upload_key: input.key,
    actor,
    ttlKey: "upload_ticket_ttl_seconds",
    ttlFallbackSec: 900,
  });
  return { ticket: minted.token, expires_at: minted.expires_at };
}

/** upload_object business logic — the full ingest pipeline. */
export async function performUpload(ticketToken: string, bytes: Buffer): Promise<{ object_uuid: string; version_uuid: string; scan_state: string }> {
  const ticket = await consumeTicket(ticketToken, "upload");
  if (!ticket || !ticket.upload_key || !ticket.namespace_uuid) {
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

  // Scan resolution: L3 disabled (dev — no clamd until S4.5) ⇒ sync gates
  // complete the pipeline clean; L3 enabled ⇒ pending until the async verdict.
  const l3Enabled = (await configValue("scan_l3_clamav_enabled")) === "true";
  const scanState = l3Enabled ? "pending" : "clean";
  const mime = "application/octet-stream";
  const namespaceUuid = ticket.namespace_uuid;
  const uploadKey = ticket.upload_key;

  // Duplicate key guard — versioning arrives with the explorer slice.
  const dup = await services.objects.list({
    filters: [
      { field: "namespace_uuid", op: "=", value: namespaceUuid },
      { field: "key", op: "=", value: uploadKey },
    ],
    page_size: 1,
  } as never);
  if (dup.rows.length > 0) {
    throw new BytepathError(409, "OBJECT_KEY_CONFLICT", "an object with this key already exists in the namespace (versioning lands with the explorer slice)");
  }

  // Metadata commit — object + version + scan events in ONE transaction
  // (svc.transaction is the declared cross-entity seam; partial commits are not a state).
  const committed = await asTicketActor(() =>
    services.objects.transaction(async (repo) => {
      const obj = await services.objects.create({
        namespace_uuid: namespaceUuid,
        key: uploadKey,
        mime,
        visibility: "organization",
        org_uuid: null,
      } as never, repo);
      const objectUuid = obj.uuid as string;
      const versionSeq = 1;
      const physicalKey = `ns/${namespaceUuid}/obj/${objectUuid}/v/${versionSeq}/${digest}`;
      const ver = await services.versions.create({
        object_uuid: objectUuid,
        version_seq: BigInt(versionSeq),
        sha256: digest,
        size_bytes: BigInt(bytes.length),
        physical_bucket: BUCKET_PRIVATE,
        physical_key: physicalKey,
        scan_state: scanState,
        scan_completed_at: scanState === "clean" ? new Date() : null,
      } as never, repo);
      const versionUuid = ver.uuid as string;
      await services.objects.update(objectUuid, {
        version: obj.version as bigint,
        current_version_uuid: versionUuid,
      } as never, repo);
      await services.scanEvents.create({
        object_uuid: objectUuid,
        object_version_uuid: versionUuid,
        layer: "l1_hash_reputation",
        verdict: "pass",
        detail: l1.detail,
      } as never, repo);
      await services.scanEvents.create({
        object_uuid: objectUuid,
        object_version_uuid: versionUuid,
        layer: "l2_structural",
        verdict: "pass",
        detail: l2.detail,
      } as never, repo);
      return { objectUuid, versionUuid, physicalKey };
    }),
  );

  // Physical bytes: staged in ingest, promoted to private once the scan
  // pipeline resolved (sync in dev), ingest copy deleted. Quarantine staging
  // for L3-pending versions arrives with S4.5.
  const cfg = await s3Config();
  try {
    await s3PutObject(cfg, BUCKET_INGEST, committed.physicalKey, bytes, mime);
    await s3PutObject(cfg, BUCKET_PRIVATE, committed.physicalKey, bytes, mime);
    await s3DeleteObject(cfg, BUCKET_INGEST, committed.physicalKey);
  } catch (err) {
    throw new BytepathError(502, "OBJECT_STORE_WRITE_FAILED", `byte write to object store failed: ${(err as Error).message}`);
  }
  return { object_uuid: committed.objectUuid, version_uuid: committed.versionUuid, scan_state: scanState };
}

// --- download pipeline --------------------------------------------------------

/** create_presigned_download_url business logic — ACL + serving gate + mint. */
export async function initDownload(objectUuid: string, actor: string, actorOrgUuid: string | null): Promise<{ ticket: string; expires_at: Date }> {
  const objs = await services.objects.list({
    filters: [{ field: "uuid", op: "=", value: objectUuid }],
    page_size: 1,
  } as never);
  const obj = objs.rows[0] as Record<string, unknown> | undefined;
  if (!obj) throw new BytepathError(404, "OBJECT_NOT_FOUND", "object not found");
  // ACL v1: organization-visible rows are tenant-scoped — a row pinned to a
  // different org is never served. Grant evaluation lands with the explorer slice.
  if (obj.org_uuid != null && actorOrgUuid != null && obj.org_uuid !== actorOrgUuid) {
    throw new BytepathError(403, "ACL_DENIED", "object belongs to a different organization");
  }
  const currentVersionUuid = obj.current_version_uuid as string | null;
  if (!currentVersionUuid) throw new BytepathError(404, "VERSION_NOT_FOUND", "object has no current version");
  const vers = await services.versions.list({
    filters: [{ field: "uuid", op: "=", value: currentVersionUuid }],
    page_size: 1,
  } as never);
  const ver = vers.rows[0] as Record<string, unknown> | undefined;
  if (!ver) throw new BytepathError(404, "VERSION_NOT_FOUND", "object version not found");
  if (ver.scan_state !== "clean") {
    throw new BytepathError(403, "SCAN_GATE_DENIED", `serving gate is fail-closed: scan_state is '${ver.scan_state}', only 'clean' may be served`);
  }
  const minted = await mintTicket({
    operation: "download",
    namespace_uuid: obj.namespace_uuid as string,
    object_uuid: objectUuid,
    object_version_uuid: currentVersionUuid,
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
  const vers = await services.versions.list({
    filters: [{ field: "uuid", op: "=", value: ticket.object_version_uuid }],
    page_size: 1,
  } as never);
  const ver = vers.rows[0] as Record<string, unknown> | undefined;
  if (!ver) throw new BytepathError(404, "VERSION_NOT_FOUND", "object version not found");
  // TOCTOU re-check: the serving gate never trusts the ticket's mint-time state.
  if (ver.scan_state !== "clean") {
    throw new BytepathError(403, "SCAN_GATE_DENIED", `serving gate is fail-closed: scan_state is '${ver.scan_state}'`);
  }
  const objs = await services.objects.list({
    filters: [{ field: "uuid", op: "=", value: ver.object_uuid as string }],
    page_size: 1,
  } as never);
  const obj = objs.rows[0] as Record<string, unknown> | undefined;
  const cfg = await s3Config();
  const bytes = await s3GetObject(cfg, ver.physical_bucket as string, ver.physical_key as string);
  if (!bytes) throw new BytepathError(502, "OBJECT_STORE_READ_FAILED", "bytes missing from the object store");
  return { bytes, mime: (obj?.mime as string) ?? "application/octet-stream", key: (obj?.key as string) ?? "download" };
}
