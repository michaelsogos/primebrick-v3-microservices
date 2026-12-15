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
import { DomainService, Filter, field, Project } from "@primebrick/dal-pg";
import { logger } from "@primebrick/sdk";
import { S3CredentialEntity } from "../domain/entities/s3_credential_entity.js";
import { NamespaceEntity } from "../domain/entities/namespace_entity.js";
import { ObjectEntity } from "../domain/entities/object_entity.js";
import { ObjectVersionEntity } from "../domain/entities/object_version_entity.js";
import { verifySigV4 } from "./sigv4-verify.js";
import { entityActor } from "../db/entity-repo.js";
import { openSecuredFieldForService } from "../db/dal.js";
import { bytepathService } from "./bytepath.js";

export class S3Error extends Error {
  constructor(
    public readonly status: number,
    public readonly s3Code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Operation → required storage.* permission (contract actions mapping). */
const OP_PERMISSION: Record<string, string> = {
  PutObject: "storage.upload",
  GetObject: "storage.download",
  HeadObject: "storage.download",
  ListObjectsV2: "storage.download",
  DeleteObject: "storage.delete",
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
}

/** Singleton — construction does no I/O. */
export const s3surface = new S3SurfaceService();
