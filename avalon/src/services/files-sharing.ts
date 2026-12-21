/**
 * FilesSharingService — the sharing write-path and discovery read-model of
 * the drive (S-SHARE, feature-drive-file-explorer — ratifiche utente
 * verbatim 2026-12-20 sera-2, BINDING):
 *
 *  - Q1=A both journeys: internal grants (user/org/team) + anonymous links
 *  - Q2=A "Condivisi con me": the discovery read materializes everything the
 *    caller can reach through grants — object rows + prefix-granted content
 *  - the granting act is gated by the `share` right (ratifica tarda-3):
 *    the owner always can, anyone else only if explicitly authorized
 *  - grant write semantics: ONE live row per (target, grantee) — re-granting
 *    REPLACES the rights atomically; what you see is what there is
 *  - links: 256-bit capability, sha256-only at rest, free expiry date (Q4=B),
 *    burn after the first COMPLETED download (Q3=A), creator management
 *    with list+revoke (Q5=A), Herald delivery + copyable url (Q7=A)
 *
 * Enforcement doctrine: same existence-hiding posture as the ACL resolver —
 * a target the caller cannot see is a 404, never a 403 leak.
 */
import { createHash, randomBytes } from "node:crypto";
import { runWithSession, NatsClient, logger, buildNatsAuthHeaders, systemAuthUser, getAuthConfig } from "@primebrick/sdk";
import { DomainService, Filter, Project, field, type FilterExpr } from "@primebrick/dal-pg";
import { actorSession, entityActor } from "../db/entity-repo.js";
import { ObjectGrantEntity } from "../domain/entities/object_grant_entity.js";
import { ObjectEntity } from "../domain/entities/object_entity.js";
import { ObjectVersionEntity } from "../domain/entities/object_version_entity.js";
import { NamespaceEntity } from "../domain/entities/namespace_entity.js";
import { ShareLinkEntity } from "../domain/entities/share_link_entity.js";
import { ConfigEntryEntity } from "../domain/entities/config_entry_entity.js";
import { ACL_RIGHTS, objectAclService } from "./object-acl.js";
import { BytepathError, bytepathService } from "./bytepath.js";
import { s3GetObject } from "./seaweed-client.js";

const GRANTEE_TYPES = ["user", "org", "team"] as const;

function notFound(): never {
  throw new BytepathError(404, "OBJECT_NOT_FOUND", "object not found");
}

export class FilesSharingService extends DomainService<ObjectGrantEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: ObjectGrantEntity,
      actor: entityActor,
      list: { searchableKeys: [], filterableKeys: new Set(["uuid", "object_uuid", "namespace_uuid"]) },
    });
  }

  // ── target resolution + share-gate ────────────────────────────────────

  /** Load the object row and enforce the share gate — the caller must carry
   *  the `share` right over it (owner implicit). 404-shaped on any failure. */
  private async assertShareGateOnObject(input: {
    objectUuid: string; userUuid: string; orgUuid: string | null; teamUuids: readonly string[];
  }, actor: string): Promise<{ uuid: string; key: string; namespace_uuid: string; owner_user_uuid: string | null }> {
    const obj = await runWithSession(actorSession(actor), () =>
      this.svcFor(ObjectEntity as never).find<Record<string, unknown>>(null, {
        filters: [Filter.fieldValue(field(ObjectEntity, "uuid"), "=", input.objectUuid)],
        throwIfNotFound: false,
      }),
    );
    if (!obj || obj.deleted_at != null) notFound();
    const ns = await runWithSession(actorSession(actor), () =>
      this.svcFor(NamespaceEntity as never).find<{ owner_user_uuid: string | null }>([Project.field(field(NamespaceEntity, "owner_user_uuid"))], {
        filters: [Filter.fieldValue(field(NamespaceEntity, "uuid"), "=", obj!.namespace_uuid as string)],
        throwIfNotFound: false,
      }),
    );
    const rights = await objectAclService.resolveObjectRights({
      objectUuid: input.objectUuid,
      objectKey: obj!.key as string,
      objectOwnerUserUuid: (obj!.owner_user_uuid as string | null) ?? null,
      namespaceUuid: obj!.namespace_uuid as string,
      namespaceOwnerUserUuid: ns?.owner_user_uuid ?? null,
      userUuid: input.userUuid,
      orgUuid: input.orgUuid,
      teamUuids: input.teamUuids,
    }, actor);
    if (!rights.has("share")) notFound();
    return {
      uuid: obj!.uuid as string,
      key: obj!.key as string,
      namespace_uuid: obj!.namespace_uuid as string,
      owner_user_uuid: (obj!.owner_user_uuid as string | null) ?? null,
    };
  }

  /** Prefix-target share gate: the caller must carry `share` at that prefix —
   *  the namespace owner always does. */
  private async assertShareGateOnPrefix(input: {
    namespaceUuid: string; prefix: string; userUuid: string; orgUuid: string | null; teamUuids: readonly string[];
  }, actor: string): Promise<void> {
    const ns = await runWithSession(actorSession(actor), () =>
      this.svcFor(NamespaceEntity as never).find<Record<string, unknown>>(null, {
        filters: [Filter.fieldValue(field(NamespaceEntity, "uuid"), "=", input.namespaceUuid)],
        throwIfNotFound: false,
      }),
    );
    if (!ns || ns.deleted_at != null) notFound();
    const rights = await objectAclService.resolvePathRights({
      namespaceUuid: input.namespaceUuid,
      namespaceOwnerUserUuid: (ns!.owner_user_uuid as string | null) ?? null,
      key: input.prefix,
      userUuid: input.userUuid,
      orgUuid: input.orgUuid,
      teamUuids: input.teamUuids,
    }, actor);
    if (!rights.has("share")) notFound();
  }

  // ── grants write-path ─────────────────────────────────────────────────

  /** Create or REPLACE the rights of one grantee on one target. Exactly one
   *  live row per (target, grantee_type, grantee_id) — re-granting is the
   *  rights-edit journey. */
  async grant(input: {
    object_uuid?: string; namespace_uuid?: string; prefix?: string;
    grantee_type: string; grantee_id: string; rights: string[];
    userUuid: string; orgUuid: string | null; teamUuids: readonly string[];
  }, actor: string): Promise<{ grant_uuid: string }> {
    if (!(GRANTEE_TYPES as readonly string[]).includes(input.grantee_type)) {
      throw new BytepathError(422, "GRANTEE_TYPE_INVALID", "grantee_type must be user, org, or team");
    }
    const rights = [...new Set(input.rights ?? [])].filter((r) => (ACL_RIGHTS as readonly string[]).includes(r));
    if (rights.length === 0) {
      throw new BytepathError(422, "RIGHTS_EMPTY", "rights must be a non-empty subset of read/write/delete/share");
    }
    const objectTarget = input.object_uuid != null;
    const prefixTarget = input.namespace_uuid != null && input.prefix != null;
    if (objectTarget === prefixTarget) {
      throw new BytepathError(422, "GRANT_TARGET_XOR", "exactly one of object_uuid or (namespace_uuid, prefix)");
    }
    if (objectTarget) {
      await this.assertShareGateOnObject({ objectUuid: input.object_uuid!, userUuid: input.userUuid, orgUuid: input.orgUuid, teamUuids: input.teamUuids }, actor);
    } else {
      await this.assertShareGateOnPrefix({ namespaceUuid: input.namespace_uuid!, prefix: input.prefix!, userUuid: input.userUuid, orgUuid: input.orgUuid, teamUuids: input.teamUuids }, actor);
    }
    // replace semantics: soft-delete every live row of the same (target, grantee), insert fresh
    const targetFilters = objectTarget
      ? [Filter.fieldValue(field(ObjectGrantEntity, "object_uuid"), "=", input.object_uuid!)]
      : [
          Filter.fieldValue(field(ObjectGrantEntity, "namespace_uuid"), "=", input.namespace_uuid!),
          Filter.fieldValue(field(ObjectGrantEntity, "prefix"), "=", input.prefix!),
        ];
    const existing = (await runWithSession(actorSession(actor), () =>
      this.svc.query<Record<string, unknown>>(null, { filters: targetFilters }),
    )) as unknown as Array<{ uuid: string; grantee_type: string; grantee_id: string; version: bigint }>;
    for (const row of existing ?? []) {
      if (row.grantee_type === input.grantee_type && row.grantee_id === input.grantee_id) {
        await runWithSession(actorSession(actor), () => this.svc.delete(row.uuid, BigInt(row.version)));
      }
    }
    const created = await runWithSession(actorSession(actor), () =>
      this.svc.create({
        object_uuid: objectTarget ? input.object_uuid! : null,
        namespace_uuid: objectTarget ? null : input.namespace_uuid!,
        prefix: objectTarget ? null : input.prefix!,
        grantee_type: input.grantee_type,
        grantee_id: input.grantee_id,
        grantee_org_uuid: input.orgUuid,
        rights,
      } as never),
    );
    return { grant_uuid: (created as { uuid: string }).uuid };
  }

  /** Revoke a grant — the caller must carry the share right over the grant's
   *  target, exactly as if re-granting. */
  async revoke(input: { grant_uuid: string; userUuid: string; orgUuid: string | null; teamUuids: readonly string[] }, actor: string): Promise<{ revoked: true }> {
    const row = (await runWithSession(actorSession(actor), () =>
      this.svc.find<Record<string, unknown>>(null, {
        filters: [Filter.fieldValue(field(ObjectGrantEntity, "uuid"), "=", input.grant_uuid)],
        throwIfNotFound: false,
      }),
    )) as { uuid: string; object_uuid: string | null; namespace_uuid: string | null; prefix: string | null; version: bigint } | null;
    if (!row) notFound();
    if (row!.object_uuid) {
      await this.assertShareGateOnObject({ objectUuid: row!.object_uuid, userUuid: input.userUuid, orgUuid: input.orgUuid, teamUuids: input.teamUuids }, actor);
    } else {
      await this.assertShareGateOnPrefix({ namespaceUuid: row!.namespace_uuid!, prefix: row!.prefix ?? "", userUuid: input.userUuid, orgUuid: input.orgUuid, teamUuids: input.teamUuids }, actor);
    }
    await runWithSession(actorSession(actor), () => this.svc.delete(row!.uuid, BigInt(row!.version)));
    return { revoked: true };
  }

  /** The direct grants on one target — the share dialog's read model. */
  async listGrants(input: {
    object_uuid?: string; namespace_uuid?: string; prefix?: string;
    userUuid: string; orgUuid: string | null; teamUuids: readonly string[];
  }, actor: string): Promise<{ items: Array<Record<string, unknown>> }> {
    const filters: FilterExpr[] = [];
    if (input.object_uuid) {
      filters.push(Filter.fieldValue(field(ObjectGrantEntity, "object_uuid"), "=", input.object_uuid));
    } else if (input.namespace_uuid) {
      filters.push(Filter.fieldValue(field(ObjectGrantEntity, "namespace_uuid"), "=", input.namespace_uuid));
      if (input.prefix != null) filters.push(Filter.fieldValue(field(ObjectGrantEntity, "prefix"), "=", input.prefix));
    } else {
      throw new BytepathError(422, "GRANT_TARGET_REQUIRED", "object_uuid or namespace_uuid is required");
    }
    const rows = (await runWithSession(actorSession(actor), () =>
      this.svc.query<Record<string, unknown>>(null, { filters }),
    )) as unknown as Array<Record<string, unknown>>;
    return {
      items: (rows ?? []).map((r) => ({
        uuid: r.uuid,
        grantee_type: r.grantee_type,
        grantee_id: r.grantee_id,
        rights: r.rights,
        object_uuid: r.object_uuid ?? null,
        namespace_uuid: r.namespace_uuid ?? null,
        prefix: r.prefix ?? null,
        created_at: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
      })),
    };
  }

  // ── "Condivisi con me" — the discovery read-model (Q2=A) ──────────────

  /** Everything shared with the caller: direct object grants + the live
   *  content of prefix grants, materialized at read time (inheritance is
   *  never copied). Own-namespace content never appears — it is not shared,
   *  it is yours. */
  async sharedWithMe(input: { userUuid: string; orgUuid: string | null; teamUuids: readonly string[] }, actor: string): Promise<{ items: Array<Record<string, unknown>> }> {
    const all = (await runWithSession(actorSession(actor), () =>
      this.svc.query<Record<string, unknown>>(null, {}),
    )) as unknown as Array<{
      uuid: string; object_uuid: string | null; namespace_uuid: string | null; prefix: string | null;
      grantee_type: string; grantee_id: string; rights: string[];
    }>;
    const mine = (all ?? []).filter((g) => {
      if (g.grantee_type === "user") return g.grantee_id === input.userUuid;
      if (g.grantee_type === "org") return input.orgUuid != null && g.grantee_id === input.orgUuid;
      if (g.grantee_type === "team") return input.teamUuids.includes(g.grantee_id);
      return false;
    });
    const items: Array<Record<string, unknown>> = [];
    const seenObjects = new Set<string>();
    for (const g of mine.filter((r) => r.object_uuid != null)) {
      const obj = await runWithSession(actorSession(actor), () =>
        this.svcFor(ObjectEntity as never).find<Record<string, unknown>>(null, {
          filters: [Filter.fieldValue(field(ObjectEntity, "uuid"), "=", g.object_uuid!)],
          throwIfNotFound: false,
        }),
      );
      if (!obj || obj.deleted_at != null) continue;
      if ((obj.owner_user_uuid as string | null) === input.userUuid) continue; // yours, not shared
      // one row per object, rights UNIONED across overlapping grant rows —
      // user+team+org grants on the same object are a legitimate state and
      // the read model mirrors the enforcement semantics (authorization
      // unions rights; discovery must not emit duplicates).
      if (seenObjects.has(obj.uuid as string)) {
        const existing = items.find((i) => i.object_uuid === (obj.uuid as string));
        if (existing) {
          existing.rights = [...new Set([...((existing.rights as string[]) ?? []), ...(g.rights ?? [])])];
        }
        continue;
      }
      seenObjects.add(obj.uuid as string);
      items.push({
        kind: "file",
        object_uuid: obj.uuid,
        namespace_uuid: obj.namespace_uuid,
        name: (obj.key as string).split("/").pop(),
        key: obj.key,
        rights: g.rights,
        via: "direct",
      });
    }
    for (const g of mine.filter((r) => r.namespace_uuid != null && r.prefix != null)) {
      const nsOwner = await runWithSession(actorSession(actor), () =>
        this.svcFor(NamespaceEntity as never).find<{ owner_user_uuid: string | null }>([Project.field(field(NamespaceEntity, "owner_user_uuid"))], {
          filters: [Filter.fieldValue(field(NamespaceEntity, "uuid"), "=", g.namespace_uuid!)],
          throwIfNotFound: false,
        }),
      );
      if (nsOwner?.owner_user_uuid === input.userUuid) continue; // your own disk
      items.push({
        kind: "folder",
        namespace_uuid: g.namespace_uuid,
        prefix: g.prefix,
        name: (g.prefix as string).replace(/\/$/, "").split("/").pop(),
        rights: g.rights,
        via: "prefix",
      });
      const objects = (await runWithSession(actorSession(actor), () =>
        this.svcFor(ObjectEntity as never).query<Record<string, unknown>>(null, {
          filters: [Filter.fieldValue(field(ObjectEntity, "namespace_uuid"), "=", g.namespace_uuid!)],
        }),
      )) as unknown as Array<{ uuid: string; key: string; deleted_at: unknown; owner_user_uuid: string | null; metadata: { folder_marker?: boolean } | null }>;
      for (const obj of objects ?? []) {
        if (obj.deleted_at != null) continue;
        if (!(obj.key as string).startsWith(g.prefix!)) continue;
        if ((obj.key as string).endsWith("/")) continue; // folder markers are not files
        if (obj.metadata?.folder_marker === true) continue; // the `.folder` marker object is the virtual-folder machinery — never a shareable file
        if (seenObjects.has(obj.uuid)) continue;
        seenObjects.add(obj.uuid);
        items.push({
          kind: "file",
          object_uuid: obj.uuid,
          namespace_uuid: g.namespace_uuid,
          name: (obj.key as string).split("/").pop(),
          key: obj.key,
          rights: g.rights,
          via: g.prefix,
        });
      }
    }
    return { items };
  }

  // ── share links ───────────────────────────────────────────────────────

  /** Mint a share link — gated by the `share` right (owner implicit). The
   *  token exists only in the returned URL; at rest only its sha256 hash. */
  async createShareLink(input: {
    object_uuid: string; expires_at: string; burn_after_read: boolean; recipients?: string[];
    userUuid: string; orgUuid: string | null; teamUuids: readonly string[];
  }, actor: string): Promise<{ link_uuid: string; url: string; emailed: number }> {
    const obj = await this.assertShareGateOnObject({ objectUuid: input.object_uuid, userUuid: input.userUuid, orgUuid: input.orgUuid, teamUuids: input.teamUuids }, actor);
    const expires = new Date(input.expires_at);
    if (!Number.isFinite(expires.getTime())) {
      throw new BytepathError(422, "EXPIRY_INVALID", "expires_at must be a valid ISO date");
    }
    if (expires.getTime() <= Date.now()) {
      throw new BytepathError(422, "EXPIRY_PAST", "expires_at must be in the future");
    }
    const token = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const created = await runWithSession(actorSession(actor), () =>
      this.svcFor(ShareLinkEntity as never).create({
        object_uuid: input.object_uuid,
        token_hash: tokenHash,
        expires_at: expires,
        burn_after_read: input.burn_after_read === true,
        use_count: 0,
        creator_user_uuid: input.userUuid,
      } as never),
    );
    const linkUuid = (created as { uuid: string }).uuid;
    const base = await this.publicBaseUrl(actor);
    const url = `${base}/svc/avalon/api/v1/actions/share_download?token=${token}`;
    let emailed = 0;
    const recipients = (input.recipients ?? []).filter((r) => typeof r === "string" && r.includes("@"));
    for (const rcpt of recipients) {
      const sent = await this.sendShareEmail(rcpt, url, obj.key.split("/").pop() ?? "file", expires, actor);
      if (sent) emailed++;
    }
    return { link_uuid: linkUuid, url, emailed };
  }

  /** Active links on one object — the creator's management surface (Q5=A).
   *  Gated by the share right — the same perimeter as minting. */
  async listShareLinks(input: {
    object_uuid: string; userUuid: string; orgUuid: string | null; teamUuids: readonly string[];
  }, actor: string): Promise<{ items: Array<Record<string, unknown>> }> {
    await this.assertShareGateOnObject({ objectUuid: input.object_uuid, userUuid: input.userUuid, orgUuid: input.orgUuid, teamUuids: input.teamUuids }, actor);
    const rows = (await runWithSession(actorSession(actor), () =>
      this.svcFor(ShareLinkEntity as never).query<Record<string, unknown>>(null, {
        filters: [Filter.fieldValue(field(ShareLinkEntity, "object_uuid"), "=", input.object_uuid)],
      }),
    )) as unknown as Array<Record<string, unknown>>;
    return {
      items: (rows ?? [])
        .filter((r) => r.deleted_at == null)
        .map((r) => ({
          uuid: r.uuid,
          object_uuid: r.object_uuid,
          expires_at: r.expires_at instanceof Date ? r.expires_at.toISOString() : r.expires_at,
          burn_after_read: r.burn_after_read === true,
          use_count: Number(r.use_count ?? 0),
          consumed_at: r.consumed_at instanceof Date ? r.consumed_at.toISOString() : null,
          revoked_at: r.revoked_at instanceof Date ? r.revoked_at.toISOString() : null,
          created_at: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
        })),
    };
  }

  /** Revoke a link — semantica forte F3: it dies immediately, whatever its
   *  natural expiry. Same share-gate as minting. */
  async revokeShareLink(input: {
    link_uuid: string; userUuid: string; orgUuid: string | null; teamUuids: readonly string[];
  }, actor: string): Promise<{ revoked: true }> {
    const row = (await runWithSession(actorSession(actor), () =>
      this.svcFor(ShareLinkEntity as never).find<Record<string, unknown>>(null, {
        filters: [Filter.fieldValue(field(ShareLinkEntity, "uuid"), "=", input.link_uuid)],
        throwIfNotFound: false,
      }),
    )) as { uuid: string; object_uuid: string; version: bigint } | null;
    if (!row) notFound();
    await this.assertShareGateOnObject({ objectUuid: row!.object_uuid, userUuid: input.userUuid, orgUuid: input.orgUuid, teamUuids: input.teamUuids }, actor);
    await runWithSession(actorSession(actor), () =>
      this.svcFor(ShareLinkEntity as never).update(row!.uuid, { version: BigInt(row!.version), revoked_at: new Date() } as never),
    );
    return { revoked: true };
  }

  /** The anonymous download resolution — the capability IS the authority.
   *  Every refusal is the same 404 shape: existence never leaks. The
   *  scan-clean serving gate applies identically (fail-closed). NO use
   *  counting here — completion is a transport fact, counted by the route. */
  async performShareDownload(token: string): Promise<{ bytes: Buffer; mime: string; name: string; link_uuid: string }> {
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const dead = (): never => { throw new BytepathError(404, "SHARE_LINK_INVALID", "share link is unknown, expired, revoked, or consumed"); };
    const link = (await runWithSession(actorSession("system:share-link"), () =>
      this.svcFor(ShareLinkEntity as never).find<Record<string, unknown>>(null, {
        filters: [Filter.fieldValue(field(ShareLinkEntity, "token_hash"), "=", tokenHash)],
        throwIfNotFound: false,
      }),
    )) as { uuid: string; object_uuid: string; expires_at: Date; burn_after_read: boolean; consumed_at: Date | null; revoked_at: Date | null; deleted_at: Date | null } | null;
    if (!link || link.deleted_at != null) dead();
    if (link!.revoked_at != null) dead();
    if (new Date(link!.expires_at).getTime() <= Date.now()) dead();
    if (link!.burn_after_read && link!.consumed_at != null) dead();
    const obj = (await runWithSession(actorSession("system:share-link"), () =>
      this.svcFor(ObjectEntity as never).find<Record<string, unknown>>(null, {
        filters: [Filter.fieldValue(field(ObjectEntity, "uuid"), "=", link!.object_uuid)],
        throwIfNotFound: false,
      }),
    )) as { uuid: string; key: string; current_version_uuid: string | null; deleted_at: unknown } | null;
    if (!obj || obj.deleted_at != null) dead();
    const ver = (await runWithSession(actorSession("system:share-link"), () =>
      this.svcFor(ObjectVersionEntity as never).find<Record<string, unknown>>(null, {
        filters: [Filter.fieldValue(field(ObjectVersionEntity, "uuid"), "=", obj!.current_version_uuid as string)],
        throwIfNotFound: false,
      }),
    )) as { scan_state: string; physical_bucket: string; physical_key: string; mime: string } | null;
    if (!ver) dead();
    // the scan-clean serving gate — inherited verbatim, fail-closed
    if (ver!.scan_state !== "clean") dead();
    const cfg = await bytepathService.s3ConfigForSharing();
    const bytes = await s3GetObject(cfg, ver!.physical_bucket, ver!.physical_key);
    if (!bytes) throw new BytepathError(502, "OBJECT_STORE_READ_FAILED", "bytes missing from the object store");
    return { bytes, mime: ver!.mime ?? "application/octet-stream", name: obj!.key.split("/").pop() ?? "download", link_uuid: link!.uuid };
  }

  /** The completion stamp — counted ONLY after the transport delivered every
   *  byte (ratifica Q3=A: interrupted never burns). Burn links stamp
   *  consumed_at on the same write. */
  async recordShareDownloadCompletion(linkUuid: string): Promise<void> {
    const rows = (await runWithSession(actorSession("system:share-link"), () =>
      this.svcFor(ShareLinkEntity as never).query<Record<string, unknown>>(null, {
        filters: [Filter.fieldValue(field(ShareLinkEntity, "uuid"), "=", linkUuid)],
      }),
    )) as unknown as Array<{ use_count: number; burn_after_read: boolean; version: bigint }>;
    const cur = rows?.[0];
    if (!cur) return;
    await runWithSession(actorSession("system:share-link"), () =>
      this.svcFor(ShareLinkEntity as never).update(linkUuid, {
        version: BigInt(cur.version),
        use_count: Number(cur.use_count ?? 0) + 1,
        ...(cur.burn_after_read ? { consumed_at: new Date() } : {}),
      } as never),
    );
  }

  // ── internals ─────────────────────────────────────────────────────────

  private async publicBaseUrl(actor: string): Promise<string> {
    try {
      const row = await runWithSession(actorSession(actor), () =>
        this.svcFor(ConfigEntryEntity as never).find<{ value?: string }>(null, {
          filters: [Filter.fieldValue(field(ConfigEntryEntity, "key"), "=", "public_gateway_base_url")],
          throwIfNotFound: false,
        }),
      );
      if (row?.value) return row.value;
    } catch { /* fall through to the dev default */ }
    return "http://localhost:3001";
  }

  private async sendShareEmail(recipient: string, url: string, fileName: string, expires: Date, actor: string): Promise<boolean> {
    try {
      if (!NatsClient.isConnected()) return false;
      const request = {
        request_id: crypto.randomUUID(),
        template_code: "drive_share_link",
        language_iso: "en-US",
        to: [recipient],
        variables: {
          share_link: url,
          file_name: fileName,
          expires_at: expires.toISOString().slice(0, 10),
        },
        initiated_by: actor,
      };
      const authHeaders = buildNatsAuthHeaders(systemAuthUser(actor), await getAuthConfig());
      await NatsClient.publish("herald.send.email", request, authHeaders);
      return true;
    } catch (err) {
      logger.warn("share-link email publish failed — the link still exists (copyable)", { err, tags: ["share"] });
      return false;
    }
  }
}

/** Singleton — construction does no I/O (lazy DAL resolution by doctrine). */
export const filesSharingService = new FilesSharingService();
