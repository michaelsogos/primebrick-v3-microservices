/**
 * PublicAssetsService — the publish/withdraw/serve business logic for the
 * public-asset plane (S-ASSETS). Owning entity: public_asset.
 *
 * The plane doctrine (arch-object-storage:784-785): email/web assets must be
 * fetchable anonymously and repeatedly — the anti-phishing defense is
 * SPF/DKIM/DMARC + controlled domain + immutability + no-upload-arbitrary,
 * never URL obscurity. This service is the ONLY writer of the perimeter:
 *
 *   - publish freezes a scan-clean object VERSION into a public_assets row —
 *     the row pins object_version_uuid, so a later mutation of the object
 *     never ripples into what the internet fetches
 *   - the scan gate is fail-closed here as everywhere: only scan_state
 *     'clean' may be published, and the serving re-checks it (TOCTOU)
 *   - immutability: a published asset_key never mutates; a new asset is a
 *     new key (the publisher versions by key: email/v1/… → email/v2/…)
 *   - withdraw is the admin kill-switch: status flips, serving stops, the
 *     row survives — history, never erasure
 *
 * Mime note: the ingest pipeline currently stamps versions
 * application/octet-stream (the declared upload mime never crosses the
 * ticket frame — pre-existing gap, out of scope here). Serving therefore
 * sniffs the image magic bytes when the stored mime is opaque: the frozen
 * bytes ARE the truth, the sniff is deterministic.
 */
import { createHash } from "node:crypto";
import { runWithSession, logger } from "@primebrick/sdk";
import { DomainService, field, Filter, Project } from "@primebrick/dal-pg";
import { actorSession, entityActor } from "../db/entity-repo.js";
import { PublicAssetEntity } from "../domain/entities/public_asset_entity.js";
import { ObjectEntity } from "../domain/entities/object_entity.js";
import { ObjectVersionEntity } from "../domain/entities/object_version_entity.js";
import { ConfigEntryEntity } from "../domain/entities/config_entry_entity.js";
import { bytepathService, BytepathError } from "./bytepath.js";

export class PublishError extends BytepathError {
  constructor(status: number, internalCode: string, message: string) {
    super(status, internalCode, message);
    this.name = "PublishError";
  }
}

/** Deterministic image magic sniffing — the frozen bytes are the truth. */
function sniffImageMime(bytes: Buffer): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 6 && bytes.toString("ascii", 0, 4) === "GIF8") return "image/gif";
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (bytes.length >= 5 && bytes.toString("utf8", 0, 5).toLowerCase().startsWith("<?xml")) return "image/svg+xml";
  if (bytes.length >= 4 && bytes.toString("utf8", 0, 4).toLowerCase() === "<svg") return "image/svg+xml";
  return null;
}

export class PublicAssetsService extends DomainService<PublicAssetEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: PublicAssetEntity,
      actor: entityActor,
      list: { searchableKeys: ["asset_key"], filterableKeys: new Set(["uuid", "asset_key", "status"]) },
    });
  }

  private async configValue(key: string): Promise<string | null> {
    const row = await this.svcFor(ConfigEntryEntity as never).find<{ value?: string }>(null, {
      filters: [Filter.fieldValue(field(ConfigEntryEntity, "key"), "=", key)],
      throwIfNotFound: false,
    });
    return row?.value ?? null;
  }

  /** The serving prefix the plane owner advertises — admin-overridable config,
   *  derived from the avalon endpoint in dev seeds. In the external-backend
   *  future (S3/CDN-fronted assets) this entry is THE override point: the
   *  plane owner knows where bytes are reachable, consumers never guess. */
  async servingBaseUrl(): Promise<string> {
    const v = await this.configValue("public_assets_base_url");
    if (!v) {
      throw new PublishError(500, "SERVING_BASE_UNCONFIGURED", "public_assets_base_url config entry missing — seed or set the plane serving prefix");
    }
    return v;
  }

  /** publish_immutable_asset — freeze a scan-clean object version onto the
   *  anonymous perimeter. Returns the serving URL as a convenience; the
   *  durable truth consumers must carry is the asset_key. */
  async publishAsset(input: { object_uuid: string; asset_key: string }, actor: string): Promise<{ asset_uuid: string; serving_url: string }> {
    const key = input.asset_key;
    if (!key || key.length > 512 || key.includes("..") || key.startsWith("/") || key.includes("?") || key.includes("#")) {
      throw new PublishError(422, "INVALID_ASSET_KEY", "asset_key must be 1-512 chars, no path traversal, no leading slash, no query/fragment");
    }
    const obj = await this.svcFor(ObjectEntity as never).find<Record<string, unknown>>(null, {
      filters: [Filter.fieldValue(field(ObjectEntity, "uuid"), "=", input.object_uuid)],
      throwIfNotFound: false,
    });
    if (!obj) throw new PublishError(404, "OBJECT_NOT_FOUND", "object not found");
    const currentVersionUuid = obj.current_version_uuid as string | null;
    if (!currentVersionUuid) throw new PublishError(404, "VERSION_NOT_FOUND", "object has no current version");
    const ver = await this.svcFor(ObjectVersionEntity as never).find<Record<string, unknown>>(null, {
      filters: [Filter.fieldValue(field(ObjectVersionEntity, "uuid"), "=", currentVersionUuid)],
      throwIfNotFound: false,
    });
    if (!ver) throw new PublishError(404, "VERSION_NOT_FOUND", "object version not found");
    // The perimeter security gate — fail-closed: nothing unscanned, pending,
    // infected or errored ever crosses onto the anonymous internet.
    if (ver.scan_state !== "clean") {
      throw new PublishError(422, "PUBLISH_SCAN_GATE_DENIED", `only scan-clean versions may be published — scan_state is '${ver.scan_state}'`);
    }
    const dup = await this.svc.find<{ uuid?: string }>(null, {
      filters: [
        Filter.fieldValue(field(PublicAssetEntity, "asset_key"), "=", key),
        Filter.fieldValue(field(PublicAssetEntity, "status"), "=", "active"),
      ],
      throwIfNotFound: false,
    });
    if (dup) {
      throw new PublishError(409, "ASSET_KEY_CONFLICT", "an active public asset already carries this key — published assets never mutate; publish a new versioned key instead");
    }
    const inserted = await runWithSession(actorSession(actor), async () =>
      (await this.svcFor(PublicAssetEntity as never).create({
        object_uuid: input.object_uuid,
        object_version_uuid: currentVersionUuid,
        asset_key: key,
        public_path: `/${key}`,
        sha256: ver.sha256 as string,
        status: "active",
        published_by: actor,
        published_at: new Date(),
      } as never)) as { uuid: string },
    );
    const base = await this.servingBaseUrl();
    logger.info("public asset published", {
      tags: ["avalon", "public-assets"],
      asset_key: key,
      object_version_uuid: currentVersionUuid,
    });
    return { asset_uuid: inserted.uuid, serving_url: `${base}${encodeURIComponent(key)}` };
  }

  /** withdraw_public_asset — the admin kill-switch. Serving stops at once;
   *  the row survives with status 'withdrawn' — history, never erasure. */
  async withdrawAsset(input: { asset_uuid: string }, actor: string): Promise<{ asset_uuid: string; status: string }> {
    const row = await this.svc.find<{ uuid: string; version: bigint; status: string }>(
      (["uuid", "version", "status"] as const).map((k) => Project.field(field(PublicAssetEntity, k))),
      {
        filters: [Filter.fieldValue(field(PublicAssetEntity, "uuid"), "=", input.asset_uuid)],
        throwIfNotFound: false,
      },
    );
    if (!row) throw new PublishError(404, "ASSET_NOT_FOUND", "public asset not found");
    if (row.status !== "active") {
      throw new PublishError(409, "ASSET_NOT_ACTIVE", `asset is '${row.status}' — only active assets can be withdrawn`);
    }
    await runWithSession(actorSession(actor), () =>
      this.svcFor(PublicAssetEntity as never).update(row.uuid, {
        version: BigInt(row.version),
        status: "withdrawn",
        withdrawn_at: new Date(),
      } as never),
    );
    logger.info("public asset withdrawn", { tags: ["avalon", "public-assets"], asset_uuid: input.asset_uuid });
    return { asset_uuid: input.asset_uuid, status: "withdrawn" };
  }

  /** serve_public_asset — the anonymous fetch. Indistinguishable 404 for
   *  unknown/withdrawn keys; TOCTOU scan re-check on the frozen version;
   *  byte-exact body with deterministic mime. */
  async serveAsset(key: string): Promise<{ bytes: Buffer; mime: string; sha256: string }> {
    if (!key) throw new PublishError(404, "ASSET_NOT_FOUND", "public asset not found");
    const row = await this.svc.find<Record<string, unknown>>(null, {
      filters: [
        Filter.fieldValue(field(PublicAssetEntity, "asset_key"), "=", key),
        Filter.fieldValue(field(PublicAssetEntity, "status"), "=", "active"),
      ],
      throwIfNotFound: false,
    });
    if (!row) throw new PublishError(404, "ASSET_NOT_FOUND", "public asset not found");
    const ver = await this.svcFor(ObjectVersionEntity as never).find<Record<string, unknown>>(null, {
      filters: [Filter.fieldValue(field(ObjectVersionEntity, "uuid"), "=", row.object_version_uuid as string)],
      throwIfNotFound: false,
    });
    if (!ver) throw new PublishError(404, "ASSET_NOT_FOUND", "public asset not found");
    // TOCTOU re-check — the serving gate never trusts publish-time state.
    if (ver.scan_state !== "clean") {
      throw new PublishError(404, "ASSET_NOT_FOUND", "public asset not found");
    }
    const bytes = await bytepathService.readPhysicalBytes(ver.physical_bucket as string, ver.physical_key as string);
    if (!bytes) throw new PublishError(502, "OBJECT_STORE_READ_FAILED", "asset bytes missing from the object store");
    // Integrity witness — the served bytes must hash to the frozen digest.
    // A mismatch is object-store corruption and must never be served.
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (digest !== (row.sha256 as string)) {
      throw new PublishError(502, "ASSET_INTEGRITY_MISMATCH", "served bytes do not match the frozen sha256 — refusing to serve");
    }
    const storedMime = ver.mime as string;
    const mime = storedMime && storedMime !== "application/octet-stream" ? storedMime : sniffImageMime(bytes) ?? storedMime ?? "application/octet-stream";
    return { bytes, mime, sha256: digest };
  }
}

/** Singleton — construction does no I/O (lazy DAL resolution by doctrine). */
export const publicAssetsService = new PublicAssetsService();
