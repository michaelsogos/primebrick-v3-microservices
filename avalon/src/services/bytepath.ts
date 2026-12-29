/**
 * BytepathService — ticketed upload/download business logic (S4.3 byte-path
 * core). Owning entity: object — the byte path exists to serve object bytes.
 *
 * Doctrine (dal-pg domain-service doc): custom queries are METHODS ON THE
 * OWNING SERVICE — reads via `this.svc`/`this.svcFor(Entity)` code-authored
 * DSL doors (`svc.query`/`svc.find` with Filter.fieldValue), cross-entity
 * writes inside the declared `svc.transaction` seam where repo ops carry
 * the actor explicitly. Never the wire `.list()` contract for internal
 * lookups — that path is meta-sanitized for entity-router traffic.
 *
 * Contract anchors (T3 storage-contract.json):
 * - bytes flow ONLY through the service — clients never touch SeaweedFS
 * - ticket = the capability: sha256-hashed at rest, single-use, TTL-bound
 * - staging ingest bucket → scan gates → private bucket; serving fail-closed
 * - L1 hash reputation + L2 structural are SYNC pre-commit gates;
 *   L3 ClamAV is async post-commit (S4.5) — dev runs with L3 disabled,
 *   so a version whose sync gates pass completes the scan pipeline clean.
 *
 * Single-use guarantee: the platform optimistic-lock compare-and-set — the
 * consume update carries the read version, exactly one concurrent consumer
 * wins, the loser aborts ERR01 and the consume fails closed.
 */
import { createHash, randomBytes } from "node:crypto";
import { runWithSession, NatsClient, logger, peekVaultSecrets } from "@primebrick/sdk";
import { DomainService, field, Filter, Project, Sort } from "@primebrick/dal-pg";
import { actorSession, entityActor } from "../db/entity-repo.js";
import { ObjectEntity } from "../domain/entities/object_entity.js";
import { ObjectVersionEntity } from "../domain/entities/object_version_entity.js";
import { AccessTicketEntity } from "../domain/entities/access_ticket_entity.js";
import { ScanEventEntity } from "../domain/entities/scan_event_entity.js";
import { NamespaceEntity } from "../domain/entities/namespace_entity.js";
import { ConfigEntryEntity } from "../domain/entities/config_entry_entity.js";
import { ThreatIntelHashEntity } from "../domain/entities/threat_intel_hash_entity.js";
import { s3PutObject, s3GetObject, s3DeleteObject, type S3ClientConfig } from "./seaweed-client.js";
import { objectAclService, actorUserUuid } from "./object-acl.js";
import { policiesService } from "./policies.js";
import { MultipartUploadEntity } from "../domain/entities/multipart_upload_entity.js";
import { loadLiveMultipartUpload, validateCompleteRequest, partPhysicalKey, sha256Hex as mpSha256Hex, InvalidComplete, NoSuchUpload, type RecordedPart } from "./multipart-core.js";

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

export const BUCKET_INGEST = "primebrick-ingest";
const BUCKET_PRIVATE = "primebrick-private";

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

type TicketRow = {
  uuid: string;
  version: bigint;
  operation: string;
  namespace_uuid: string | null;
  object_uuid: string | null;
  object_version_uuid: string | null;
  upload_key: string | null;
  owner_user_uuid: string | null;
  max_uses: number;
  use_count: number;
  expires_at: Date;
};

const TICKET_FIELDS = (["uuid", "version", "operation", "namespace_uuid", "object_uuid", "object_version_uuid", "upload_key", "owner_user_uuid", "max_uses", "use_count", "expires_at"] as const).map(
  (k) => Project.field(field(AccessTicketEntity, k)),
);

export class BytepathService extends DomainService<ObjectEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: ObjectEntity,
      actor: entityActor,
      list: { searchableKeys: ["key"], filterableKeys: new Set(["uuid", "namespace_uuid", "key"]) },
    });
  }

  // --- config (internal reads via the code-authored door) -------------------

  private async configValue(key: string): Promise<string | null> {
    const row = await this.svcFor(ConfigEntryEntity as never).find<{ value?: string }>(null, {
      filters: [Filter.fieldValue(field(ConfigEntryEntity, "key"), "=", key)],
      throwIfNotFound: false,
    });
    return row?.value ?? null;
  }

  private async configInt(key: string, fallback: number): Promise<number> {
    const v = await this.configValue(key);
    const n = v == null ? NaN : Number.parseInt(v, 10);
    return Number.isFinite(n) ? n : fallback;
  }

  /** Public read of the object-store config — the share-link serving path
   *  resolves bytes through the same client config as the ticket path. */
  async s3ConfigForSharing(): Promise<S3ClientConfig> {
    return this.s3Config();
  }

  private async s3Config(): Promise<S3ClientConfig> {
    // vault-first (arch-vault-kms M10): the credential family lives in
    // VaultStorage custody post-migration — zero-DB hot path replacing the
    // per-op config reads; config fallback rides the transition only.
    const vault = peekVaultSecrets();
    const endpoint = vault?.get("seaweedfs_s3_endpoint") ?? (await this.configValue("seaweedfs_s3_endpoint"));
    const accessKey = vault?.get("seaweedfs_access_key") ?? (await this.configValue("seaweedfs_access_key"));
    const secretKey = vault?.get("seaweedfs_secret_key") ?? (await this.configValue("seaweedfs_secret_key"));
    if (!endpoint || !accessKey || !secretKey) {
      throw new BytepathError(500, "OBJECT_STORE_CONFIG_MISSING", "seaweedfs endpoint/credentials missing from config_entries");
    }
    return { endpoint, accessKey, secretKey };
  }

  /** Physical bytes read — the single governed seam every serving path
   *  (ticket download, S3 surface) funnels through. Never bypasses the
   *  object-store client config resolution. */
  async readPhysicalBytes(physicalBucket: string, physicalKey: string): Promise<Buffer | null> {
    const cfg = await this.s3Config();
    return s3GetObject(cfg, physicalBucket, physicalKey);
  }

  /** Physical bytes write — the governed seam for staging movements that are
   *  NOT object promotions (multipart part staging). Object bytes proper always
   *  travel inside ingestBytes; this seam exists only for transient parts. */
  async writePhysicalBytes(physicalBucket: string, physicalKey: string, bytes: Buffer, mime: string): Promise<void> {
    const cfg = await this.s3Config();
    await s3PutObject(cfg, physicalBucket, physicalKey, bytes, mime);
  }

  /** Physical bytes delete — staging cleanup seam (multipart abort/complete)
   *  and the retention sweep's governed purge path (S-QUOTA+RETENTION). S3
   *  delete is idempotent by contract: a missing key is a success, so a
   *  crash between byte-delete and row-delete is safely retried. */
  async deletePhysicalBytes(physicalBucket: string, physicalKey: string): Promise<void> {
    const cfg = await this.s3Config();
    await s3DeleteObject(cfg, physicalBucket, physicalKey);
  }

  // --- tickets ----------------------------------------------------------------

  /** Mint a ticket — returns the cleartext token (shown once, never stored). */
  private async mintTicket(opts: {
    operation: "upload" | "download";
    namespace_uuid: string;
    object_uuid?: string | null;
    object_version_uuid?: string | null;
    upload_key?: string | null;
    owner_user_uuid?: string | null;
    actor: string;
    ttlKey: string;
    ttlFallbackSec: number;
  }): Promise<{ token: string; expires_at: Date }> {
    const token = randomBytes(32).toString("hex");
    const hash = sha256Hex(Buffer.from(token, "utf8"));
    const ttlSec = await this.configInt(opts.ttlKey, opts.ttlFallbackSec);
    const expires = new Date(Date.now() + ttlSec * 1000);
    await runWithSession(actorSession(opts.actor), () =>
      this.svcFor(AccessTicketEntity as never).create({
        token_hash: hash,
        operation: opts.operation,
        namespace_uuid: opts.namespace_uuid,
        object_uuid: opts.object_uuid ?? null,
        object_version_uuid: opts.object_version_uuid ?? null,
        upload_key: opts.upload_key ?? null,
        owner_user_uuid: opts.owner_user_uuid ?? null,
        max_uses: 1,
        use_count: 0,
        expires_at: expires,
      } as never),
    );
    return { token, expires_at: expires };
  }

  /** Consume a ticket — single-use via optimistic-lock compare-and-set. */
  private async consumeTicket(token: string, operation: string): Promise<TicketRow | null> {
    const hash = sha256Hex(Buffer.from(token, "utf8"));
    return runWithSession(actorSession("ticket:bytepath"), async () => {
      const row = await this.svcFor(AccessTicketEntity as never).find<TicketRow>(TICKET_FIELDS, {
        filters: [Filter.fieldValue(field(AccessTicketEntity, "token_hash"), "=", hash)],
        throwIfNotFound: false,
      });
      if (!row) return null;
      if (row.operation !== operation) return null;
      if (row.use_count >= row.max_uses) return null;
      if (new Date(row.expires_at).getTime() <= Date.now()) return null;
      try {
        // int4 columns are plain numbers in the projection — number arithmetic;
        // the version crosses the documented precision boundary as bigint
        // (ext-json.mdx: "const version = BigInt(row.version)").
        const nextUse = row.use_count + 1;
        await this.svcFor(AccessTicketEntity as never).update(row.uuid, {
          version: BigInt(row.version),
          use_count: nextUse,
          consumed_at: nextUse >= row.max_uses ? new Date() : null,
        } as never);
      } catch (err) {
        // ERR01 optimistic-lock conflict → the race loser fails closed. Every
        // other error is real and must surface — never blanket-swallowed.
        if ((err as { code?: string })?.code === "ERR01") return null;
        throw err;
      }
      return row;
    });
  }

  // --- scan gates (sync L1 + L2) ----------------------------------------------

  private async l1HashReputation(digest: string): Promise<{ pass: boolean; detail: string }> {
    const hit = await this.svcFor(ThreatIntelHashEntity as never).find<{ sha256?: string }>(null, {
      filters: [Filter.fieldValue(field(ThreatIntelHashEntity, "sha256"), "=", digest)],
      throwIfNotFound: false,
    });
    return hit
      ? { pass: false, detail: "sha256 matches threat intelligence feed" }
      : { pass: true, detail: "no hash reputation hit" };
  }

  /** L2 structural validation — v1: executable magic bytes are rejected outright. */
  private l2Structural(bytes: Buffer): { pass: boolean; detail: string } {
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

  // --- mime resolution (R7.2 mime-loss repair, ratifiche R10+E5) -------------

  /** Byte-magic sniff — the explicit table of common types (E5 contract:
   *  png/jpeg/gif/webp/pdf/zip-family/7z/mp4 + the utf8 text heuristic).
   *  The sniff is the AUTHORITY for what the bytes actually are; the client
   *  declaration is never trusted alone. Returns null when nothing matches —
   *  never a guess dressed as knowledge. */
  private sniffMime(bytes: Buffer): string | null {
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
    if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "image/gif";
    if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
    if (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return "application/pdf";
    // ZIP family — OOXML documents (docx/xlsx/pptx) ARE zip containers; the
    // honest answer at magic level is the container, the inner refinement is
    // a structural-parse story the bytepath never performs.
    if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return "application/zip";
    if (bytes.length >= 6 && bytes[0] === 0x37 && bytes[1] === 0x7a && bytes[2] === 0xbc && bytes[3] === 0xaf && bytes[4] === 0x27 && bytes[5] === 0x1c) return "application/x-7z-compressed";
    // ISO-BMFF mp4/mov family — the ftyp box at offset 4.
    if (bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return "video/mp4";
    return null;
  }

  /** utf8 text heuristic — no NUL bytes in the sample and the bytes decode
   *  as well-formed UTF-8. Applied only when neither magic nor declaration
   *  say anything: a bare octet-stream of pure text deserves the honest
   *  text/plain, never the binary shame. */
  private looksLikeUtf8Text(bytes: Buffer): boolean {
    const sample = bytes.subarray(0, Math.min(bytes.length, 8192));
    if (sample.length === 0) return false;
    for (const b of sample) {
      if (b === 0x00) return false;
    }
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(sample);
      return true;
    } catch {
      return false;
    }
  }

  /** The resolution chain (E5): confident magic wins — the bytes never lie;
   *  absent that, a non-octet-stream declaration stands; absent that, the
   *  utf8 heuristic; the floor is the honest octet-stream. */
  private resolveMime(bytes: Buffer, declaredMime: string | null): string {
    const sniffed = this.sniffMime(bytes);
    if (sniffed) return sniffed;
    if (declaredMime && declaredMime !== "application/octet-stream") return declaredMime;
    if (this.looksLikeUtf8Text(bytes)) return "text/plain";
    return declaredMime ?? "application/octet-stream";
  }

  /** The upload size cap chain (D4 verbatim ratifica: the limit is admin
   *  governance per DISCO, riding the same policy row as the quota — never a
   *  user choice, never a bare global). Resolution: the namespace override
   *  row's max_upload_bytes wins; absent, the global row's; absent, the
   *  max_upload_bytes config; the floor is the historic 64 MiB default. */
  private async resolveUploadCapBytes(namespaceUuid: string, namespaceOwnerUserUuid: string | null, actor: string): Promise<number> {
    const quota = await policiesService.resolveQuota(namespaceUuid, namespaceOwnerUserUuid, actor);
    const overrideCap = (quota.policy as { max_upload_bytes?: bigint | number | null } | null)?.max_upload_bytes;
    if (overrideCap != null && quota.policy?.namespace_uuid != null) return Number(overrideCap);
    const globalCap = (quota.globalRow as { max_upload_bytes?: bigint | number | null } | null)?.max_upload_bytes;
    if (globalCap != null) return Number(globalCap);
    return this.configInt("max_upload_bytes", 64 * 1024 * 1024);
  }

  // --- upload pipeline ----------------------------------------------------------

  /** The shared upload-target validation (R7.2 extraction — the browser
   *  multipart init and the legacy ticket mint run the IDENTICAL gates,
   *  never two copies): key sanity, the declared-size cap at the policy
   *  chain, namespace active, the ACL write-gate, the quota hard gate and
   *  tenant pinning. Returns the validated namespace row. */
  private async validateUploadTarget(input: { namespace_uuid: string; key: string; size_bytes: number }, actor: string, actorOrgUuid: string | null, actorTeamUuids: readonly string[]): Promise<{ uuid: string; org_uuid: string | null; owner_user_uuid: string | null }> {
    if (!input.key || input.key.length === 0 || input.key.length > 1024 || input.key.includes("..")) {
      throw new BytepathError(422, "INVALID_OBJECT_KEY", "object key must be 1-1024 chars without path traversal");
    }
    const ns = await this.svcFor(NamespaceEntity as never).find<{ uuid: string; org_uuid: string | null; version: number; owner_user_uuid: string | null }>(["uuid", "org_uuid", "version", "owner_user_uuid"].map((k) => Project.field(field(NamespaceEntity, k))), {
      filters: [
        Filter.fieldValue(field(NamespaceEntity, "uuid"), "=", input.namespace_uuid),
        Filter.fieldValue(field(NamespaceEntity, "status"), "=", "active"),
      ],
      throwIfNotFound: false,
    });
    if (!ns) throw new BytepathError(404, "NAMESPACE_NOT_FOUND", "namespace not found or not active");
    // The upload size cap (D4): admin governance per-disco riding the quota
    // policy row — enforced here on the DECLARED size for the honest
    // immediate refusal, then again on the real bytes inside the ingest
    // funnel (a lying declaration never bypasses anything).
    const maxBytes = await this.resolveUploadCapBytes(input.namespace_uuid, ns.owner_user_uuid ?? null, actor);
    if (!Number.isFinite(input.size_bytes) || input.size_bytes < 0 || input.size_bytes > maxBytes) {
      throw new BytepathError(413, "UPLOAD_SIZE_EXCEEDS_CAP", `the file exceeds the upload size limit of this disk (${maxBytes} bytes) — ask the administrator for a larger limit`);
    }
    // ACL write-gate FIRST (S-GRANTS): writing at a key path requires the write
    // right — namespace ownership (implicit ALL) or an additive grant union
    // over ancestor prefixes plus, for a new-version write, the existing
    // object's grants. Non-user actors are the orthogonal machine path
    // (ratifica T3) and never user-shaped. The gate precedes EVERY mutation
    // (tenant pinning included) and denial is existence-hiding: the
    // unauthorized writer must learn nothing about the namespace.
    const userUuid = actorUserUuid(actor);
    if (userUuid) {
      const existing = await this.svcFor(ObjectEntity as never).find<{ uuid: string }>([Project.field(field(ObjectEntity, "uuid"))], {
        filters: [
          Filter.fieldValue(field(ObjectEntity, "namespace_uuid"), "=", input.namespace_uuid),
          Filter.fieldValue(field(ObjectEntity, "key"), "=", input.key),
        ],
        throwIfNotFound: false,
      });
      const pathRights = await objectAclService.resolvePathRights({
        namespaceUuid: input.namespace_uuid,
        namespaceOwnerUserUuid: ns.owner_user_uuid ?? null,
        key: input.key,
        userUuid,
        orgUuid: actorOrgUuid,
        teamUuids: actorTeamUuids,
        existingObjectUuid: (existing as { uuid?: string } | null)?.uuid ?? null,
      }, actor);
      if (!pathRights.has("write")) {
        throw new BytepathError(404, "NAMESPACE_NOT_FOUND", "namespace not found or not active");
      }
    }
    // Quota hard gate (S-QUOTA, F4 ratifica: warnings configurable, the block
    // never is): the upload init is the single chokepoint where bytes enter,
    // so the cap check lives here and nowhere else. Resolution per D1=A:
    // namespace override wins, personal disks fall to the global default,
    // ownerless platform namespaces are never implicitly capped. Accounting
    // is the live-query sum — never a counter.
    {
      const quota = await policiesService.resolveQuota(input.namespace_uuid, ns.owner_user_uuid ?? null, actor);
      if (quota.cap_bytes != null) {
        const usage = await policiesService.usageForNamespace(input.namespace_uuid, actor);
        if (usage.used_bytes + input.size_bytes > quota.cap_bytes) {
          throw new BytepathError(
            507,
            "QUOTA_EXCEEDED",
            `the disk is full — ${usage.used_bytes + input.size_bytes} bytes would exceed the quota cap of ${quota.cap_bytes}; free space or ask the administrator for a larger cap`,
          );
        }
      }
    }
    // Tenant pinning (v1 semantics): the artifact invariant "object org_uuid must
    // exactly match namespace org_uuid" makes the namespace the tenant boundary.
    // Namespaces minted org-less through admin CRUD are pinned to the first
    // uploading tenant at mint time — the AUTHENTICATED leg, so the byte-leg
    // capability can stay anonymous. A pinned namespace never changes tenant.
    if (ns.org_uuid == null && actorOrgUuid != null) {
      await runWithSession(actorSession(actor), () =>
        this.svcFor(NamespaceEntity as never).update(ns.uuid, {
          version: BigInt(ns.version),
          org_uuid: actorOrgUuid,
        } as never),
      );
    } else if (ns.org_uuid != null && actorOrgUuid != null && ns.org_uuid !== actorOrgUuid) {
      throw new BytepathError(403, "TENANT_MISMATCH", "namespace is pinned to a different organization");
    }
    return { uuid: ns.uuid, org_uuid: ns.org_uuid, owner_user_uuid: ns.owner_user_uuid ?? null };
  }

  /** create_presigned_upload_url business logic — validates and mints. */
  async initUpload(input: { namespace_uuid: string; key: string; mime: string; size_bytes: number }, actor: string, actorOrgUuid: string | null, ownerUserUuid: string | null = null, actorTeamUuids: readonly string[] = []): Promise<{ ticket: string; expires_at: Date }> {
    await this.validateUploadTarget(input, actor, actorOrgUuid, actorTeamUuids);
    const minted = await this.mintTicket({
      operation: "upload",
      namespace_uuid: input.namespace_uuid,
      upload_key: input.key,
      owner_user_uuid: ownerUserUuid,
      actor,
      ttlKey: "upload_ticket_ttl_seconds",
      ttlFallbackSec: 900,
    });
    return { ticket: minted.token, expires_at: minted.expires_at };
  }

  // --- browser multipart sessions (R7.2 — one pipeline, never two) -----------

  /** The configured part size for browser slicing — the client never picks:
   *  the server says how large the slices are and enforces it at the byte
   *  leg, so the proxy memory stays bounded by construction. */
  async multipartPartSizeBytes(): Promise<number> {
    return this.configInt("multipart_part_size_bytes", 8 * 1024 * 1024);
  }

  /** Browser multipart init — same validation gates as the legacy ticket
   *  mint, then the session row: upload_id randomBytes(32) hex (same
   *  entropy/capability class as the ticket), TTL-bound, declared_mime
   *  pinned inside the row so the declaration survives to the funnel. */
  async initMultipartUpload(input: { namespace_uuid: string; key: string; mime: string; size_bytes: number }, actor: string, actorOrgUuid: string | null, actorTeamUuids: readonly string[] = []): Promise<{ upload_id: string; part_size_bytes: number; expires_at: Date }> {
    const ns = await this.validateUploadTarget(input, actor, actorOrgUuid, actorTeamUuids);
    const ttlHours = await this.configInt("multipart_upload_ttl_hours", 24);
    const uploadId = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000);
    await runWithSession(actorSession(actor), () =>
      this.svcFor(MultipartUploadEntity as never).create({
        namespace_uuid: ns.uuid,
        key: input.key,
        org_uuid: actorOrgUuid ?? ns.org_uuid,
        upload_id: uploadId,
        state: "initiated",
        parts: [],
        expires_at: expiresAt,
        declared_mime: input.mime,
      } as never),
    );
    return { upload_id: uploadId, part_size_bytes: await this.multipartPartSizeBytes(), expires_at: expiresAt };
  }

  /** The upload_part byte leg — the upload_id IS the capability (same model
   *  as the single-use ticket: unguessable 256-bit, TTL-bound, scoped to the
   *  one session). Stages the bytes at the mp/ convention and registers the
   *  part — the session row validation is the only gate, exactly like the
   *  machine surface. Part size is enforced against the server-declared
   *  slice size: the proxy memory stays bounded by construction. */
  async performUploadPart(uploadId: string, partNumber: number, bytes: Buffer): Promise<{ etag: string }> {
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
      throw new BytepathError(422, "INVALID_PART_NUMBER", "part number must be an integer between 1 and 10000");
    }
    try {
      await loadLiveMultipartUpload((e) => this.svcFor(e), uploadId);
    } catch (err) {
      if (err instanceof NoSuchUpload) throw new BytepathError(404, "UPLOAD_SESSION_NOT_FOUND", err.message);
      throw err;
    }
    const maxPart = await this.multipartPartSizeBytes();
    if (bytes.length === 0) {
      throw new BytepathError(422, "EMPTY_PART", "a part carries at least one byte");
    }
    if (bytes.length > maxPart) {
      throw new BytepathError(413, "PART_SIZE_EXCEEDS_CAP", `the part exceeds the server-declared slice size (${maxPart} bytes)`);
    }
    const etag = mpSha256Hex(bytes);
    const physicalKey = partPhysicalKey(uploadId, partNumber);
    await this.writePhysicalBytes(BUCKET_INGEST, physicalKey, bytes, "application/octet-stream");
    // parts jsonb merge — read-modify-write under the platform optimistic
    // lock. Parallel parts on the same session race structurally: the CAS
    // loser retries internally, bounded — the client never sees a platform
    // concurrency artifact. (Shared shape with the machine surface — the
    // merge loop is the same logic over the same entity.)
    const part = { part_number: partNumber, etag, size_bytes: bytes.length, physical_key: physicalKey };
    let merged = false;
    for (let attempt = 0; attempt < 6 && !merged; attempt++) {
      const fresh = await loadLiveMultipartUpload((e) => this.svcFor(e), uploadId);
      const parts = Array.isArray(fresh.parts) ? (fresh.parts as Array<Record<string, unknown>>) : [];
      const next = parts.filter((p) => p.part_number !== partNumber);
      next.push(part);
      next.sort((a, b) => (a.part_number as number) - (b.part_number as number));
      try {
        await runWithSession(actorSession("upload-part:bytepath"), () =>
          this.svcFor(MultipartUploadEntity as never).update(fresh.uuid as never, {
            version: BigInt(fresh.version as number | bigint),
            parts: next,
          } as never),
        );
        merged = true;
      } catch (err) {
        if ((err as { code?: string })?.code !== "ERR01") throw err;
      }
    }
    if (!merged) {
      await this.deletePhysicalBytes(BUCKET_INGEST, physicalKey).catch(() => undefined);
      throw new BytepathError(500, "PART_REGISTRATION_CONTENTION", "part registration contention — retry the part");
    }
    return { etag };
  }

  /** Browser multipart complete — session-auth. The write-gate re-runs at
   *  complete time (rights could have been revoked mid-upload: the mint-time
   *  check never authorizes the future), the request validates against the
   *  recorded parts, the assembly funnels through the SAME ingestBytes gates
   *  as every other path — one pipeline, never two — with the declared_mime
   *  threading into the sniff-first resolution. */
  async completeMultipartUpload(uploadId: string, requestedParts: Array<{ part_number: number; etag: string }>, actor: string, actorOrgUuid: string | null, ownerUserUuid: string | null, actorTeamUuids: readonly string[] = []): Promise<{ object_uuid: string; version_uuid: string; scan_state: string }> {
    let row;
    try {
      row = await loadLiveMultipartUpload((e) => this.svcFor(e), uploadId);
    } catch (err) {
      if (err instanceof NoSuchUpload) throw new BytepathError(404, "UPLOAD_SESSION_NOT_FOUND", err.message);
      throw err;
    }
    // Write-gate re-check — the completing caller must carry the write right
    // over the session's target, exactly as at init time.
    const userUuid = actorUserUuid(actor);
    if (userUuid) {
      const nsRow = await this.svcFor(NamespaceEntity as never).find<{ owner_user_uuid: string | null }>([Project.field(field(NamespaceEntity, "owner_user_uuid"))], {
        filters: [Filter.fieldValue(field(NamespaceEntity, "uuid"), "=", row.namespace_uuid)],
        throwIfNotFound: false,
      });
      const existing = await this.svcFor(ObjectEntity as never).find<{ uuid: string }>([Project.field(field(ObjectEntity, "uuid"))], {
        filters: [
          Filter.fieldValue(field(ObjectEntity, "namespace_uuid"), "=", row.namespace_uuid),
          Filter.fieldValue(field(ObjectEntity, "key"), "=", row.key),
        ],
        throwIfNotFound: false,
      });
      const pathRights = await objectAclService.resolvePathRights({
        namespaceUuid: row.namespace_uuid,
        namespaceOwnerUserUuid: (nsRow as { owner_user_uuid?: string | null } | null)?.owner_user_uuid ?? null,
        key: row.key,
        userUuid,
        orgUuid: actorOrgUuid,
        teamUuids: actorTeamUuids,
        existingObjectUuid: (existing as { uuid?: string } | null)?.uuid ?? null,
      }, actor);
      if (!pathRights.has("write")) {
        throw new BytepathError(404, "UPLOAD_SESSION_NOT_FOUND", "the upload id does not exist or is no longer live");
      }
    }
    let ordered: RecordedPart[];
    try {
      ordered = validateCompleteRequest(row, requestedParts);
    } catch (err) {
      if (err instanceof InvalidComplete) throw new BytepathError(422, `UPLOAD_COMPLETE_${err.mpCode.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`, err.message);
      throw err;
    }
    const chunks: Buffer[] = [];
    for (const part of ordered) {
      const partBytes = await this.readPhysicalBytes(BUCKET_INGEST, part.physical_key);
      if (!partBytes) throw new BytepathError(500, "STAGED_PART_MISSING", `staged part ${part.part_number} bytes missing`);
      chunks.push(partBytes);
    }
    const assembled = Buffer.concat(chunks);
    // THE funnel — same L1/L2 gates, cap, quota, tenant authority, versioning
    // and metadata commit as every other byte ingress. The declared mime
    // rides the session row into the sniff-first resolution.
    const r = await this.ingestBytes(row.namespace_uuid, row.key, assembled, actorOrgUuid, actor, ownerUserUuid, row.declared_mime ?? null);
    await runWithSession(actorSession(actor), () =>
      this.svcFor(MultipartUploadEntity as never).update(row.uuid as never, {
        version: BigInt(row.version as number | bigint),
        state: "completed",
        completed_object_uuid: r.object_uuid,
      } as never),
    );
    const recorded = (Array.isArray(row.parts) ? row.parts : []) as Array<{ physical_key?: string }>;
    for (const part of recorded) {
      if (part.physical_key) await this.deletePhysicalBytes(BUCKET_INGEST, part.physical_key).catch(() => undefined);
    }
    return r;
  }

  /** Browser multipart abort — session-auth. Drops the staged parts
   *  best-effort then marks the session aborted; the TTL reaper owns
   *  abandonment either way. */
  async abortMultipartUpload(uploadId: string, actor: string): Promise<{ aborted: true }> {
    let row;
    try {
      row = await loadLiveMultipartUpload((e) => this.svcFor(e), uploadId);
    } catch (err) {
      if (err instanceof NoSuchUpload) throw new BytepathError(404, "UPLOAD_SESSION_NOT_FOUND", err.message);
      throw err;
    }
    const recorded = (Array.isArray(row.parts) ? row.parts : []) as Array<{ physical_key?: string }>;
    for (const part of recorded) {
      if (part.physical_key) await this.deletePhysicalBytes(BUCKET_INGEST, part.physical_key).catch(() => undefined);
    }
    await runWithSession(actorSession(actor), () =>
      this.svcFor(MultipartUploadEntity as never).update(row.uuid as never, {
        version: BigInt(row.version as number | bigint),
        state: "aborted",
      } as never),
    );
    return { aborted: true };
  }

  /** upload_object business logic — the full ingest pipeline. */
  async performUpload(ticketToken: string, bytes: Buffer, callerOrgUuid: string | null): Promise<{ object_uuid: string; version_uuid: string; scan_state: string }> {
    const ticket = await this.consumeTicket(ticketToken, "upload");
    if (!ticket || !ticket.upload_key || !ticket.namespace_uuid) {
      throw new BytepathError(403, "TICKET_INVALID", "upload ticket is unknown, expired, exhausted, or wrong-operation");
    }
    return this.ingestBytes(ticket.namespace_uuid, ticket.upload_key, bytes, callerOrgUuid, "ticket:bytepath", ticket.owner_user_uuid ?? null);
  }

  /** The ticket-independent ingest core (S4.4 extraction): L1/L2 sync gates →
   *  scan resolution → duplicate guard → tenant authority → metadata tx commit
   *  → physical bytes staging+promotion. Both the ticket frame (browser uploads)
   *  and the S3 surface (SigV4 machine uploads) funnel through the SAME gates —
   *  one pipeline, never two.
   *
   *  declaredMime (R7.2 mime-loss repair): what the uploader SAID the bytes
   *  are — never trusted alone. The resolution is sniff-first: confident
   *  byte-magic wins, a non-octet-stream declaration stands absent magic,
   *  the utf8 heuristic catches bare text, the floor is honest octet-stream. */
  async ingestBytes(namespaceUuid: string, uploadKey: string, bytes: Buffer, callerOrgUuid: string | null, actor: string, ownerUserUuid: string | null = null, declaredMime: string | null = null): Promise<{ object_uuid: string; version_uuid: string; scan_state: string }> {
    const digest = sha256Hex(bytes);

    // L1 — hash reputation (sync pre-commit gate)
    const l1 = await this.l1HashReputation(digest);
    if (!l1.pass) throw new BytepathError(422, "SCAN_L1_REJECTED", `L1 hash reputation rejected the upload: ${l1.detail}`);

    // L2 — structural validation (sync pre-commit gate)
    const l2 = this.l2Structural(bytes);
    if (!l2.pass) throw new BytepathError(422, "SCAN_L2_REJECTED", `L2 structural validation rejected the upload: ${l2.detail}`);

    // Scan resolution: L3 disabled (dev — no clamd until S4.5) ⇒ sync gates
    // complete the pipeline clean; L3 enabled ⇒ pending until the async verdict.
    const l3Enabled = (await this.configValue("scan_l3_clamav_enabled")) === "true";
    const scanState = l3Enabled ? "pending" : "clean";
    const mime = this.resolveMime(bytes, declaredMime);

    // Versioning — user-ratified semantics 2026-12-20 ("Sostituisci +
    // conserva storia", feature-drive-file-explorer S-VERSIONING): a live
    // object with the same key NEVER rejects the upload — the new bytes
    // become the next version_seq of the SAME object through the identical
    // scan-gated pipeline, and the current-version pointer flips atomically
    // in the commit tx below. Soft-deleted rows are invisible to this lookup
    // (default EXCLUDED scope): re-upload-after-delete births a fresh object
    // with its own chain — the dead chain's history stays with the dead row.
    const dup = await this.svc.find<{ uuid?: string; version?: bigint }>(null, {
      filters: [
        Filter.fieldValue(field(ObjectEntity, "namespace_uuid"), "=", namespaceUuid),
        Filter.fieldValue(field(ObjectEntity, "key"), "=", uploadKey),
      ],
      throwIfNotFound: false,
    });

    // Tenant authority: the namespace row owns org_uuid (artifact invariant);
    // the byte-leg caller context is only a fallback for org-less namespaces.
    // Tenant pinning lives HERE — in the shared ingest core, never in the
    // ticket frame: the namespace boundary decision is transport-independent,
    // and the S3 machine path never mints a ticket (empirically proven: the
    // frame-side pinning never fires for SigV4 uploads). Org-less namespaces
    // pin to the first authenticated uploading tenant; a pinned namespace
    // never changes tenant.
    const nsRow = await this.svcFor(NamespaceEntity as never).find<{ org_uuid: string | null; owner_user_uuid: string | null; version: number }>([Project.field(field(NamespaceEntity, "org_uuid")), Project.field(field(NamespaceEntity, "owner_user_uuid")), Project.field(field(NamespaceEntity, "version"))], {
      filters: [Filter.fieldValue(field(NamespaceEntity, "uuid"), "=", namespaceUuid)],
      throwIfNotFound: false,
    });
    let nsOrgUuid = (nsRow?.org_uuid as string | null) ?? null;
    if (nsOrgUuid == null && callerOrgUuid != null && nsRow) {
      await runWithSession(actorSession(actor), () =>
        this.svcFor(NamespaceEntity as never).update(namespaceUuid, {
          version: BigInt(nsRow.version),
          org_uuid: callerOrgUuid,
        } as never),
      );
      nsOrgUuid = callerOrgUuid;
    } else if (nsOrgUuid != null && callerOrgUuid != null && nsOrgUuid !== callerOrgUuid) {
      throw new BytepathError(403, "TENANT_MISMATCH", "namespace is pinned to a different organization");
    }

    // Upload size cap on the REAL bytes (D4 double enforcement): the init-time
    // check trusted the declaration — here the bytes are real, so underselling
    // the declaration never bypasses the per-disk admin limit.
    {
      const maxBytes = await this.resolveUploadCapBytes(namespaceUuid, (nsRow?.owner_user_uuid as string | null) ?? null, actor);
      if (bytes.length > maxBytes) {
        throw new BytepathError(413, "UPLOAD_SIZE_EXCEEDS_CAP", `the file exceeds the upload size limit of this disk (${maxBytes} bytes) — ask the administrator for a larger limit`);
      }
    }

    // Quota — the AUTHORITATIVE gate (S-QUOTA+RETENTION). The init-time check
    // trusts the DECLARED size; here the bytes are real, so underselling the
    // declaration never bypasses the cap. Both upload surfaces (ticket frame
    // and S3 machine path) funnel through this single pipeline — one
    // enforcement point, never two.
    {
      const quota = await policiesService.resolveQuota(namespaceUuid, (nsRow?.owner_user_uuid as string | null) ?? null, actor);
      if (quota.cap_bytes != null) {
        const usage = await policiesService.usageForNamespace(namespaceUuid, actor);
        if (usage.used_bytes + bytes.length > quota.cap_bytes) {
          throw new BytepathError(
            507,
            "QUOTA_EXCEEDED",
            `the disk is full — ${usage.used_bytes + bytes.length} bytes would exceed the quota cap of ${quota.cap_bytes}; free space or ask the administrator for a larger cap`,
          );
        }
      }
    }

    // Metadata commit — object + version + scan events in ONE declared tx seam;
    // repo ops carry the actor explicitly (the sanctioned seam contract).
    const committed = await this.svc.transaction(async (repo) => {
      // The versioning fork: creation births the object row at seq 1;
      // re-upload reuses the SAME object row and extends its chain. Either
      // way exactly one version row + one atomic pointer flip — never two.
      let objectUuid: string;
      let objectRowVersion: bigint;
      let versionSeq: number;
      if (dup?.uuid) {
        objectUuid = dup.uuid as string;
        objectRowVersion = BigInt(dup.version as bigint);
        // next seq is monotonic over ALL versions of the chain — deleted ones
        // included: a purged historic version must never see its seq reused,
        // or "history" would resurrect ambiguous rows. The object_versions
        // (object_uuid, version_seq) unique index is the construction-level
        // net underneath: a racing twin re-upload fails honestly, never corrupts.
        const lastVersion = (await repo.find(
          ObjectVersionEntity,
          [Project.field(field(ObjectVersionEntity, "version_seq"))],
          {
            filters: [Filter.fieldValue(field(ObjectVersionEntity, "object_uuid"), "=", objectUuid)],
            sorting: [Sort.by(field(ObjectVersionEntity, "version_seq"), "DESC")],
            throwIfNotFound: false,
            deletedRecords: "INCLUDED",
          } as never,
        )) as { version_seq?: bigint } | null;
        versionSeq = Number(lastVersion?.version_seq ?? 0n) + 1;
      } else {
        // columns verbatim from object_entity.ts — mime is a VERSION column,
        // visibility uses the artifact default 'private' (contract ACL vocabulary).
        const obj = (await repo.add(ObjectEntity, {
          namespace_uuid: namespaceUuid,
          key: uploadKey,
          visibility: "private",
          org_uuid: nsOrgUuid ?? callerOrgUuid,
          owner_user_uuid: ownerUserUuid,
          metadata: {},
        }, { actor: actor })) as { uuid: string; version: bigint };
        objectUuid = obj.uuid;
        objectRowVersion = obj.version;
        versionSeq = 1;
      }
      const physicalKey = `ns/${namespaceUuid}/obj/${objectUuid}/v/${versionSeq}/${digest}`;
      // columns verbatim from object_version_entity.ts — mime is required here,
      // scanned_at (never scan_completed_at), scan_detail jsonb, internal engine stamp.
      const ver = (await repo.add(ObjectVersionEntity, {
        object_uuid: objectUuid,
        version_seq: BigInt(versionSeq),
        sha256: digest,
        size_bytes: BigInt(bytes.length),
        physical_bucket: BUCKET_PRIVATE,
        physical_key: physicalKey,
        mime,
        scan_state: scanState,
        scan_detail: {},
        scan_engine: "primebrick-internal",
        scanned_at: scanState === "clean" ? new Date() : null,
      }, { actor: actor })) as { uuid: string };
      const versionUuid = ver.uuid;
      await repo.update(ObjectEntity, { uuid: objectUuid, version: objectRowVersion, current_version_uuid: versionUuid }, { actor: actor });
      // scan_events artifact vocabulary verbatim (storage-schema.sql:139-140):
      // layer l1_hash_reputation/l2_structural_validation, result clean/infected/error/rejected,
      // engine required (internal gates stamp the service engine), detail jsonb object.
      await repo.add(ScanEventEntity, {
        object_version_uuid: versionUuid,
        layer: "l1_hash_reputation",
        result: "clean",
        engine: "primebrick-internal",
        detail: { message: l1.detail },
      }, { actor: actor });
      await repo.add(ScanEventEntity, {
        object_version_uuid: versionUuid,
        layer: "l2_structural_validation",
        result: "clean",
        engine: "primebrick-internal",
        detail: { message: l2.detail },
      }, { actor: actor });
      return { objectUuid, versionUuid, physicalKey };
    });

    // Physical bytes: staged in ingest, promoted to private once the scan
    // pipeline resolved (sync in dev), ingest copy deleted. Quarantine staging
    // for L3-pending versions arrives with S4.5.
    const cfg = await this.s3Config();
    try {
      await s3PutObject(cfg, BUCKET_INGEST, committed.physicalKey, bytes, mime);
      await s3PutObject(cfg, BUCKET_PRIVATE, committed.physicalKey, bytes, mime);
      await s3DeleteObject(cfg, BUCKET_INGEST, committed.physicalKey);
    } catch (err) {
      throw new BytepathError(502, "OBJECT_STORE_WRITE_FAILED", `byte write to object store failed: ${(err as Error).message}`);
    }

    // S4.5 async scan dispatch — only L3-pending versions carry scan work.
    // The durable job lands FIRST (the scanner drains a persistent stream),
    // the wake is fire-and-forget (the waker may only ever trigger a boot).
    // Q5 ratified: a lost publish is the accepted hole — the upload still
    // succeeds, the failure is logged structured so the hole is observable.
    if (scanState === "pending") {
      try {
        // Writeback-rework envelope (2026-12-18): physical coordinates ride
        // the request — the PG-free scanner must never look them up.
        await NatsClient.publish("avscan.scan.requested", {
          object_version_uuid: committed.versionUuid,
          sha256: digest,
          size_bytes: bytes.length,
          physical_bucket: BUCKET_PRIVATE,
          physical_key: committed.physicalKey,
        });
      } catch (err) {
        logger.error("scan job publish failed post-commit — object stays pending without a queued scan job (accepted hole, manual retry required)", {
          tags: ["avalon", "avscan"],
          object_version_uuid: committed.versionUuid,
          error: (err as Error).message,
        });
      }
      try {
        await NatsClient.publishEphemeralLossy("system.wake.avscan", { reason: "scan_work" });
      } catch (err) {
        logger.warn("wake publish failed — scanner boot not triggered for this work item", {
          tags: ["avalon", "avscan"],
          error: (err as Error).message,
        });
      }
    }

    return { object_uuid: committed.objectUuid, version_uuid: committed.versionUuid, scan_state: scanState };
  }

  // --- download pipeline --------------------------------------------------------

  /** create_presigned_download_url business logic — ACL + serving gate + mint. */
  async initDownload(objectUuid: string, actor: string, actorOrgUuid: string | null, versionUuid?: string, actorTeamUuids: readonly string[] = []): Promise<{ ticket: string; expires_at: Date }> {
    const obj = await this.svc.find<Record<string, unknown>>(null, {
      filters: [Filter.fieldValue(field(ObjectEntity, "uuid"), "=", objectUuid)],
      throwIfNotFound: false,
    });
    if (!obj) throw new BytepathError(404, "OBJECT_NOT_FOUND", "object not found");
    // ACL read-gate (S-GRANTS — the visibility column is DEAD as an access
    // mechanism, ratifiche utente 2026-12-20): serving requires the read
    // right — object ownership or namespace ownership (implicit ALL) or the
    // additive union of object grants + ancestor-prefix grants. Non-user
    // actors are the orthogonal machine path (ratifica T3). Denial is
    // existence-hiding: 404 exactly as a nonexistent object, never 403 — the
    // probe must never learn the object exists. Cross-org grants do not exist
    // in v1, so tenant separation is a consequence of the grant algebra, not
    // a separate check.
    const downloadUserUuid = actorUserUuid(actor);
    if (downloadUserUuid) {
      const nsOwner = await this.svcFor(NamespaceEntity as never).find<{ owner_user_uuid: string | null }>([Project.field(field(NamespaceEntity, "owner_user_uuid"))], {
        filters: [Filter.fieldValue(field(NamespaceEntity, "uuid"), "=", obj.namespace_uuid as string)],
        throwIfNotFound: false,
      });
      const rights = await objectAclService.resolveObjectRights({
        objectUuid,
        objectKey: obj.key as string,
        objectOwnerUserUuid: (obj.owner_user_uuid as string | null) ?? null,
        namespaceUuid: obj.namespace_uuid as string,
        namespaceOwnerUserUuid: (nsOwner as { owner_user_uuid?: string | null } | null)?.owner_user_uuid ?? null,
        userUuid: downloadUserUuid,
        orgUuid: actorOrgUuid,
        teamUuids: actorTeamUuids,
      }, actor);
      if (!rights.has("read")) {
        throw new BytepathError(404, "OBJECT_NOT_FOUND", "object not found");
      }
    }
    // Version pinning (S-VERSIONING recovery): an explicit version_uuid serves
    // THAT historic version — verified to belong to the object, never a
    // cross-object guess; absent, the current pointer wins as always. The
    // ticket pins object_version_uuid either way, so a later re-upload can
    // never silently swap what an already-minted ticket will serve.
    let servedVersionUuid: string;
    if (versionUuid !== undefined) {
      servedVersionUuid = versionUuid;
    } else {
      const currentVersionUuid = obj.current_version_uuid as string | null;
      if (!currentVersionUuid) throw new BytepathError(404, "VERSION_NOT_FOUND", "object has no current version");
      servedVersionUuid = currentVersionUuid;
    }
    const ver = await this.svcFor(ObjectVersionEntity as never).find<Record<string, unknown>>(null, {
      filters: [
        Filter.fieldValue(field(ObjectVersionEntity, "uuid"), "=", servedVersionUuid),
        Filter.fieldValue(field(ObjectVersionEntity, "object_uuid"), "=", objectUuid),
      ],
      throwIfNotFound: false,
    });
    if (!ver) throw new BytepathError(404, "VERSION_NOT_FOUND", "object version not found");
    if (ver.scan_state !== "clean") {
      throw new BytepathError(403, "SCAN_GATE_DENIED", `serving gate is fail-closed: scan_state is '${ver.scan_state}', only 'clean' may be served`);
    }
    const minted = await this.mintTicket({
      operation: "download",
      namespace_uuid: obj.namespace_uuid as string,
      object_uuid: objectUuid,
      object_version_uuid: servedVersionUuid,
      actor,
      ttlKey: "download_ticket_ttl_seconds",
      ttlFallbackSec: 300,
    });
    return { ticket: minted.token, expires_at: minted.expires_at };
  }

  /** download_object business logic — ticket consume + serving re-check + bytes. */
  async performDownload(ticketToken: string): Promise<{ bytes: Buffer; mime: string; key: string }> {
    const ticket = await this.consumeTicket(ticketToken, "download");
    if (!ticket || !ticket.object_version_uuid) {
      throw new BytepathError(403, "TICKET_INVALID", "download ticket is unknown, expired, exhausted, or wrong-operation");
    }
    const ver = await this.svcFor(ObjectVersionEntity as never).find<Record<string, unknown>>(null, {
      filters: [Filter.fieldValue(field(ObjectVersionEntity, "uuid"), "=", ticket.object_version_uuid)],
      throwIfNotFound: false,
    });
    if (!ver) throw new BytepathError(404, "VERSION_NOT_FOUND", "object version not found");
    // TOCTOU re-check: the serving gate never trusts the ticket's mint-time state.
    if (ver.scan_state !== "clean") {
      throw new BytepathError(403, "SCAN_GATE_DENIED", `serving gate is fail-closed: scan_state is '${ver.scan_state}'`);
    }
    const obj = await this.svc.find<Record<string, unknown>>(null, {
      filters: [Filter.fieldValue(field(ObjectEntity, "uuid"), "=", ver.object_uuid as string)],
      throwIfNotFound: false,
    });
    const cfg = await this.s3Config();
    const bytes = await s3GetObject(cfg, ver.physical_bucket as string, ver.physical_key as string);
    if (!bytes) throw new BytepathError(502, "OBJECT_STORE_READ_FAILED", "bytes missing from the object store");
    return { bytes, mime: (ver.mime as string) ?? "application/octet-stream", key: (obj?.key as string) ?? "download" };
  }
}

/** Singleton — construction does no I/O (lazy DAL resolution by doctrine). */
export const bytepathService = new BytepathService();
