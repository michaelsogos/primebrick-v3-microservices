/**
 * S3-compatible surface — authentication and operation backend. The request
 * carries no platform session: the SigV4 credential IS the actor (M2M pure,
 * ratified). Fail-closed by construction: every denial is an S3-protocol
 * error, never data.
 *
 * Chain: parse access_key_id → credential lookup (status/expiry) → plaintext
 * secret via transparent FLE read → inverse-verify the signature → per-operation
 * permission check against the credential's own grants → namespace scoping.
 */
import { createHash, randomBytes } from "node:crypto";
import { DomainService, Filter, field, Project } from "@primebrick/dal-pg";
import { logger } from "@primebrick/sdk";
import { runWithSession } from "@primebrick/sdk";
import { S3CredentialEntity } from "../domain/entities/s3_credential_entity.js";
import { NamespaceEntity } from "../domain/entities/namespace_entity.js";
import { ObjectEntity } from "../domain/entities/object_entity.js";
import { ObjectVersionEntity } from "../domain/entities/object_version_entity.js";
import { MultipartUploadEntity } from "../domain/entities/multipart_upload_entity.js";
import { ConfigEntryEntity } from "../domain/entities/config_entry_entity.js";
import { verifySigV4 } from "./sigv4-verify.js";
import { entityActor, actorSession } from "../db/entity-repo.js";
import { openSecuredFieldForService } from "../db/dal.js";
import { bytepathService, BUCKET_INGEST } from "./bytepath.js";

export class S3Error extends Error {
  constructor(
    public readonly status: number,
    public readonly s3Code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Operation → required storage.* permission (contract actions mapping).
 *  Multipart lifecycle maps to storage.upload exactly like s3:PutObject in
 *  real AWS IAM — the upload workflow is one permission class. */
const OP_PERMISSION: Record<string, string> = {
  PutObject: "storage.upload",
  GetObject: "storage.download",
  HeadObject: "storage.download",
  ListObjectsV2: "storage.download",
  DeleteObject: "storage.delete",
  CreateMultipartUpload: "storage.upload",
  UploadPart: "storage.upload",
  CompleteMultipartUpload: "storage.upload",
  AbortMultipartUpload: "storage.upload",
  ListParts: "storage.upload",
};

export interface S3AuthContext {
  credentialUuid: string;
  actor: string;
  orgUuid: string | null;
  namespaceUuidPinned: string | null;
  permissions: readonly string[];
}

export class S3SurfaceService extends DomainService<S3CredentialEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: S3CredentialEntity,
      actor: entityActor,
      list: { searchableKeys: [], filterableKeys: new Set(["access_key_id", "uuid", "status"]) },
    });
  }

  /** Authenticate one signed request. rawPath/rawQuery are what the SERVICE
   *  received (prefix-stripped by the proxy); the canonical reconstruction
   *  re-prepends the client-facing prefix — empirically proven: the SDK signs
   *  the full endpoint path `/svc/storage/s3/...`. */
  async authenticate(input: {
    method: string;
    rawPath: string;
    rawQuery: string;
    headers: Record<string, string | string[] | undefined>;
  }): Promise<S3AuthContext> {
    const authz = input.headers["authorization"];
    const authzStr = Array.isArray(authz) ? authz[0] : authz;
    const credMatch = authzStr ? /Credential=([^/,\s]+)\//.exec(authzStr) : null;
    if (!credMatch) {
      throw new S3Error(403, "AccessDenied", "missing or malformed SigV4 authorization");
    }
    const accessKeyId = credMatch[1];
    // writeMode:"only" vertical read (arch ratified — the ONE sanctioned
    // escape): the secret never travels generic read paths, so the verifier
    // reads the ciphertext through an EXPLICIT code-authored projection and
    // opens it service-side with the row-subject DEK. HMAC physics demands
    // the plaintext; the plaintext never leaves this process — it is the
    // HMAC key, never a response value. This composition is the storage
    // service's vertical business logic, not an ARCH generic.
    const cred = await this.svc.find<Record<string, unknown>>(
      [
        Project.field(field(S3CredentialEntity, "uuid")),
        Project.field(field(S3CredentialEntity, "status")),
        Project.field(field(S3CredentialEntity, "expires_at")),
        Project.field(field(S3CredentialEntity, "org_uuid")),
        Project.field(field(S3CredentialEntity, "namespace_uuid")),
        Project.field(field(S3CredentialEntity, "permissions")),
        Project.field(field(S3CredentialEntity, "secret_key_ciphertext")),
      ] as never,
      {
        filters: [Filter.fieldValue(field(S3CredentialEntity, "access_key_id"), "=", accessKeyId)],
        throwIfNotFound: false,
      },
    );
    if (!cred) {
      throw new S3Error(403, "InvalidAccessKeyId", "the access key id does not exist");
    }
    if (cred.status !== "active") {
      throw new S3Error(403, "AccessDenied", `credential is ${cred.status as string}`);
    }
    if (cred.expires_at instanceof Date && cred.expires_at.getTime() < Date.now()) {
      throw new S3Error(403, "AccessDenied", "credential is expired");
    }
    const ciphertext = cred.secret_key_ciphertext as string | undefined;
    if (!ciphertext) {
      throw new S3Error(500, "InternalError", "credential secret unreadable");
    }
    const plaintext = await openSecuredFieldForService({ subject: cred.uuid as string, ciphertext });
    const verdict = verifySigV4({
      method: input.method,
      rawPath: `/svc/storage${input.rawPath}`,
      rawQuery: input.rawQuery,
      headers: input.headers,
      secretKey: plaintext,
    });
    if (!verdict.ok) {
      throw new S3Error(403, "SignatureDoesNotMatch", verdict.error ?? "signature verification failed");
    }
    return {
      credentialUuid: cred.uuid as string,
      actor: `s3cred:${cred.uuid as string}`,
      orgUuid: (cred.org_uuid as string | null) ?? null,
      namespaceUuidPinned: (cred.namespace_uuid as string | null) ?? null,
      permissions: (cred.permissions as readonly string[]) ?? [],
    };
  }

  /** Authorize one operation + resolve the bucket to its namespace. */
  async authorizeNamespace(auth: S3AuthContext, operation: string, bucket: string): Promise<{ uuid: string; org_uuid: string | null }> {
    const required = OP_PERMISSION[operation];
    if (required && !auth.permissions.includes(required)) {
      throw new S3Error(403, "AccessDenied", `credential lacks ${required}`);
    }
    const ns = await this.svcFor(NamespaceEntity as never).find<{ uuid: string; org_uuid: string | null }>(null, {
      filters: [
        Filter.fieldValue(field(NamespaceEntity, "code"), "=", bucket),
        Filter.fieldValue(field(NamespaceEntity, "status"), "=", "active"),
      ],
      throwIfNotFound: false,
    });
    if (!ns) {
      throw new S3Error(404, "NoSuchBucket", "the bucket does not exist");
    }
    // Namespace anti-escalation binding: a pinned credential may touch only
    // its own namespace, never the rest of the store.
    if (auth.namespaceUuidPinned && ns.uuid !== auth.namespaceUuidPinned) {
      throw new S3Error(403, "AccessDenied", "credential is scoped to a different namespace");
    }
    return ns;
  }

  /** Touch last_used_at — fire-and-forget audit cadence, never blocking bytes. */
  private touchUsed(auth: S3AuthContext): void {
    void this.svc.update(auth.credentialUuid, { last_used_at: new Date() } as never).catch(() => undefined);
  }

  async putObject(auth: S3AuthContext, bucket: string, key: string, bytes: Buffer): Promise<{ sha256: string }> {
    const ns = await this.authorizeNamespace(auth, "PutObject", bucket);
    // The SAME ingest pipeline as the ticket path — L1/L2 gates, tenant
    // authority, metadata commit, physical staging. Never a raw passthrough.
    const r = await bytepathService.ingestBytes(ns.uuid, key, bytes, auth.orgUuid ?? ns.org_uuid, auth.actor);
    this.touchUsed(auth);
    const ver = await this.svcFor(ObjectVersionEntity as never).find<{ sha256: string }>(null, {
      filters: [Filter.fieldValue(field(ObjectVersionEntity, "uuid"), "=", r.version_uuid)],
      throwIfNotFound: true,
    });
    return { sha256: ver?.sha256 ?? "" };
  }

  private async currentVersion(namespaceUuid: string, key: string, op = "?"): Promise<Record<string, unknown>> {
    const obj = await this.svcFor(ObjectEntity as never).find<Record<string, unknown>>(null, {
      filters: [
        Filter.fieldValue(field(ObjectEntity, "namespace_uuid"), "=", namespaceUuid),
        Filter.fieldValue(field(ObjectEntity, "key"), "=", key),
      ],
      throwIfNotFound: false,
    });
    if (!obj) {
      logger.warn("[s3surface] object lookup miss", { namespaceUuid, key, keyLength: key.length, op });
      throw new S3Error(404, "NoSuchKey", "the key does not exist");
    }
    const ver = await this.svcFor(ObjectVersionEntity as never).find<Record<string, unknown>>(null, {
      filters: [Filter.fieldValue(field(ObjectVersionEntity, "uuid"), "=", obj.current_version_uuid as string)],
      throwIfNotFound: false,
    });
    if (!ver) throw new S3Error(404, "NoSuchKey", "the object has no current version");
    // Serving gate — fail-closed, identical to the ticket path: only clean
    // bytes may ever be served.
    if (ver.scan_state !== "clean") {
      throw new S3Error(403, "AccessDenied", `scan gate: scan_state is '${ver.scan_state as string}'`);
    }
    return ver;
  }

  async getObject(auth: S3AuthContext, bucket: string, key: string): Promise<{ bytes: Buffer; mime: string; sha256: string }> {
    const ns = await this.authorizeNamespace(auth, "GetObject", bucket);
    const ver = await this.currentVersion(ns.uuid, key, "GetObject");
    const bytes = await bytepathService.readPhysicalBytes(ver.physical_bucket as string, ver.physical_key as string);
    if (!bytes) throw new S3Error(500, "InternalError", "bytes missing from the object store");
    this.touchUsed(auth);
    return { bytes, mime: (ver.mime as string) ?? "application/octet-stream", sha256: ver.sha256 as string };
  }

  async headObject(auth: S3AuthContext, bucket: string, key: string): Promise<{ size: bigint; mime: string; sha256: string }> {
    const ns = await this.authorizeNamespace(auth, "HeadObject", bucket);
    const ver = await this.currentVersion(ns.uuid, key, "HeadObject");
    this.touchUsed(auth);
    return { size: ver.size_bytes as bigint, mime: (ver.mime as string) ?? "application/octet-stream", sha256: ver.sha256 as string };
  }

  async listObjects(auth: S3AuthContext, bucket: string, prefix: string, maxKeys: number): Promise<Array<{ key: string; size: bigint; sha256: string; last_modified: unknown }>> {
    const ns = await this.authorizeNamespace(auth, "ListObjectsV2", bucket);
    this.touchUsed(auth);
    // svc.query — the multi-row code-authored DSL door (list() takes the
    // wire-shaped EntityListQuery instead — wrong tool for internal queries).
    const rows = await this.svcFor(ObjectEntity as never).query<Record<string, unknown>>(null, {
      filters: [Filter.fieldValue(field(ObjectEntity, "namespace_uuid"), "=", ns.uuid)],
    });
    const out: Array<{ key: string; size: bigint; sha256: string; last_modified: unknown }> = [];
    for (const obj of rows) {
      const key = obj.key as string;
      if (prefix && !key.startsWith(prefix)) continue;
      if (out.length >= Math.min(maxKeys, 1000)) break;
      const ver = obj.current_version_uuid
        ? await this.svcFor(ObjectVersionEntity as never).find<Record<string, unknown>>(null, {
            filters: [Filter.fieldValue(field(ObjectVersionEntity, "uuid"), "=", obj.current_version_uuid as string)],
            throwIfNotFound: false,
          })
        : null;
      out.push({
        key,
        size: (ver?.size_bytes as bigint) ?? 0n,
        sha256: (ver?.sha256 as string) ?? "",
        last_modified: ver?.created_at ?? obj.created_at,
      });
    }
    return out;
  }

  async deleteObject(auth: S3AuthContext, bucket: string, key: string): Promise<void> {
    const ns = await this.authorizeNamespace(auth, "DeleteObject", bucket);
    const obj = await this.svcFor(ObjectEntity as never).find<{ uuid: string }>(null, {
      filters: [
        Filter.fieldValue(field(ObjectEntity, "namespace_uuid"), "=", ns.uuid),
        Filter.fieldValue(field(ObjectEntity, "key"), "=", key),
      ],
      throwIfNotFound: false,
    });
    // S3 semantics: deleting a missing key is a silent success (idempotent
    // delete by protocol contract) — only existing rows hit the delete path.
    if (obj) {
      await this.svcFor(ObjectEntity as never).delete(obj.uuid as never, { actor: auth.actor } as never);
    }
    this.touchUsed(auth);
  }

  // --- multipart lifecycle (contract multipart_semantics verbatim) -------------
  // Create opens the initiated row; UploadPart stages bytes in the ingest
  // bucket recording the per-part sha256; Complete concatenates server-side
  // and funnels the assembled bytes through the SAME ingestBytes gates as
  // PutObject — no metadata row exists before the gated Complete, so the scan
  // gate is structurally impossible to bypass; Abort drops staged parts.

  private async mpConfigTtlHours(): Promise<number> {
    const row = await this.svcFor(ConfigEntryEntity as never).find<{ value?: string }>(null, {
      filters: [Filter.fieldValue(field(ConfigEntryEntity, "key"), "=", "multipart_upload_ttl_hours")],
      throwIfNotFound: false,
    });
    const n = row?.value == null ? NaN : Number.parseInt(row.value, 10);
    return Number.isFinite(n) ? n : 24;
  }

  /** Load the upload row for an operation — every state or expiry violation
   *  is the S3 NoSuchUpload vocabulary, never a generic error. */
  private async loadLiveUpload(uploadId: string, namespaceUuid: string, key: string): Promise<Record<string, unknown>> {
    const row = await this.svcFor(MultipartUploadEntity as never).find<Record<string, unknown>>(null, {
      filters: [Filter.fieldValue(field(MultipartUploadEntity, "upload_id"), "=", uploadId)],
      throwIfNotFound: false,
    });
    if (!row || row.state !== "initiated") {
      throw new S3Error(404, "NoSuchUpload", "the upload id does not exist or is no longer live");
    }
    if (new Date(row.expires_at as string | Date).getTime() <= Date.now()) {
      throw new S3Error(404, "NoSuchUpload", "the upload id is expired");
    }
    if (row.namespace_uuid !== namespaceUuid || row.key !== key) {
      throw new S3Error(404, "NoSuchUpload", "the upload id does not match this bucket and key");
    }
    return row;
  }

  async createMultipartUpload(auth: S3AuthContext, bucket: string, key: string): Promise<{ uploadId: string }> {
    const ns = await this.authorizeNamespace(auth, "CreateMultipartUpload", bucket);
    if (!key || key.length > 1024 || key.includes("..") || key.startsWith("/") || key.endsWith("/")) {
      throw new S3Error(400, "InvalidArgument", "object key must be 1-1024 chars without traversal or boundary slashes");
    }
    const ttlHours = await this.mpConfigTtlHours();
    const uploadId = randomBytes(32).toString("hex");
    await runWithSession(actorSession(auth.actor), () =>
      this.svcFor(MultipartUploadEntity as never).create({
        namespace_uuid: ns.uuid,
        key,
        org_uuid: auth.orgUuid ?? ns.org_uuid,
        upload_id: uploadId,
        state: "initiated",
        parts: [],
        expires_at: new Date(Date.now() + ttlHours * 3600 * 1000),
      } as never),
    );
    this.touchUsed(auth);
    return { uploadId };
  }

  async uploadPart(auth: S3AuthContext, bucket: string, key: string, uploadId: string, partNumber: number, bytes: Buffer): Promise<{ etag: string }> {
    const ns = await this.authorizeNamespace(auth, "UploadPart", bucket);
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
      throw new S3Error(400, "InvalidArgument", "part number must be an integer between 1 and 10000");
    }
    await this.loadLiveUpload(uploadId, ns.uuid, key);
    const etag = createHash("sha256").update(bytes).digest("hex");
    const physicalKey = `mp/${uploadId}/${partNumber}`;
    await bytepathService.writePhysicalBytes(BUCKET_INGEST, physicalKey, bytes, "application/octet-stream");
    // parts jsonb merge — read-modify-write under the platform optimistic
    // lock. Parallel UploadPart calls on the same upload race structurally
    // (the SDK multiplexes parts): the CAS loser retries internally, bounded —
    // the client never sees a platform concurrency artifact.
    const part = { part_number: partNumber, etag, size_bytes: bytes.length, physical_key: physicalKey };
    let merged = false;
    for (let attempt = 0; attempt < 6 && !merged; attempt++) {
      const row = await this.loadLiveUpload(uploadId, ns.uuid, key);
      const parts = Array.isArray(row.parts) ? (row.parts as Array<Record<string, unknown>>) : [];
      const next = parts.filter((p) => p.part_number !== partNumber);
      next.push(part);
      next.sort((a, b) => (a.part_number as number) - (b.part_number as number));
      try {
        await runWithSession(actorSession(auth.actor), () =>
          this.svcFor(MultipartUploadEntity as never).update(row.uuid as never, {
            version: BigInt(row.version as number | bigint),
            parts: next,
          } as never),
        );
        merged = true;
      } catch (err) {
        if ((err as { code?: string })?.code !== "ERR01") throw err;
      }
    }
    if (!merged) {
      await bytepathService.deletePhysicalBytes(BUCKET_INGEST, physicalKey).catch(() => undefined);
      throw new S3Error(500, "InternalError", "part registration contention — retry the part");
    }
    this.touchUsed(auth);
    return { etag };
  }

  async completeMultipartUpload(
    auth: S3AuthContext,
    bucket: string,
    key: string,
    uploadId: string,
    requestedParts: Array<{ part_number: number; etag: string }>,
  ): Promise<{ sha256: string }> {
    const ns = await this.authorizeNamespace(auth, "CompleteMultipartUpload", bucket);
    const row = await this.loadLiveUpload(uploadId, ns.uuid, key);
    if (requestedParts.length === 0) {
      throw new S3Error(400, "InvalidRequest", "the complete request must list at least one part");
    }
    const recorded = (Array.isArray(row.parts) ? row.parts : []) as Array<{ part_number: number; etag: string; size_bytes: number; physical_key: string }>;
    for (let i = 0; i < requestedParts.length; i++) {
      const rp = requestedParts[i];
      if (i > 0 && rp.part_number <= requestedParts[i - 1].part_number) {
        throw new S3Error(400, "InvalidPartOrder", "parts must be listed in ascending order");
      }
      const rec = recorded.find((p) => p.part_number === rp.part_number);
      if (!rec || rec.etag !== rp.etag) {
        throw new S3Error(400, "InvalidPart", `part ${rp.part_number} is missing or its ETag does not match`);
      }
      // S3 minimum-part-size rule: every part except the last is ≥ 5 MiB.
      if (i < requestedParts.length - 1 && rec.size_bytes < 5 * 1024 * 1024) {
        throw new S3Error(400, "EntityTooSmall", `part ${rp.part_number} is smaller than the 5 MiB minimum`);
      }
    }
    const ordered = requestedParts.map((rp) => recorded.find((p) => p.part_number === rp.part_number)!);
    const chunks: Buffer[] = [];
    for (const part of ordered) {
      const bytes = await bytepathService.readPhysicalBytes(BUCKET_INGEST, part.physical_key);
      if (!bytes) throw new S3Error(500, "InternalError", `staged part ${part.part_number} bytes missing`);
      chunks.push(bytes);
    }
    const assembled = Buffer.concat(chunks);
    // THE funnel — the assembled bytes pass the same L1/L2 gates, cap, tenant
    // authority and metadata commit as any PutObject. A rejection here leaves
    // the upload row initiated: the client may abort or retry; the TTL reaper
    // owns abandonment. No object row ever exists before this line succeeds.
    const r = await bytepathService.ingestBytes(ns.uuid, key, assembled, auth.orgUuid ?? ns.org_uuid, auth.actor);
    await runWithSession(actorSession(auth.actor), () =>
      this.svcFor(MultipartUploadEntity as never).update(row.uuid as never, {
        version: BigInt(row.version as number | bigint),
        state: "completed",
        completed_object_uuid: r.object_uuid,
      } as never),
    );
    for (const part of recorded) {
      await bytepathService.deletePhysicalBytes(BUCKET_INGEST, part.physical_key).catch(() => undefined);
    }
    this.touchUsed(auth);
    const ver = await this.svcFor(ObjectVersionEntity as never).find<{ sha256: string }>(null, {
      filters: [Filter.fieldValue(field(ObjectVersionEntity, "uuid"), "=", r.version_uuid)],
      throwIfNotFound: true,
    });
    return { sha256: ver?.sha256 ?? "" };
  }

  async abortMultipartUpload(auth: S3AuthContext, bucket: string, key: string, uploadId: string): Promise<void> {
    const ns = await this.authorizeNamespace(auth, "AbortMultipartUpload", bucket);
    const row = await this.loadLiveUpload(uploadId, ns.uuid, key);
    const recorded = (Array.isArray(row.parts) ? row.parts : []) as Array<{ physical_key: string }>;
    for (const part of recorded) {
      if (part.physical_key) {
        await bytepathService.deletePhysicalBytes(BUCKET_INGEST, part.physical_key).catch(() => undefined);
      }
    }
    await runWithSession(actorSession(auth.actor), () =>
      this.svcFor(MultipartUploadEntity as never).update(row.uuid as never, {
        version: BigInt(row.version as number | bigint),
        state: "aborted",
      } as never),
    );
    this.touchUsed(auth);
  }

  async listParts(auth: S3AuthContext, bucket: string, key: string, uploadId: string): Promise<Array<{ part_number: number; etag: string; size_bytes: number }>> {
    const ns = await this.authorizeNamespace(auth, "ListParts", bucket);
    const row = await this.loadLiveUpload(uploadId, ns.uuid, key);
    this.touchUsed(auth);
    const recorded = (Array.isArray(row.parts) ? row.parts : []) as Array<{ part_number: number; etag: string; size_bytes: number }>;
    return recorded.map((p) => ({ part_number: p.part_number, etag: p.etag, size_bytes: p.size_bytes }));
  }
}

/** Singleton — construction does no I/O. */
export const s3surface = new S3SurfaceService();
