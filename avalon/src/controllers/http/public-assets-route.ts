/**
 * Public-asset plane action routes (S-ASSETS) — publish/withdraw are
 * permission-gated admin operations; serve is the anonymous public perimeter
 * (the ONLY anonymous byte surface in the platform without a ticket).
 * Controllers are thin: auth + validation from the factory, ONE service call
 * per handler, transport response only.
 */
import { z } from "zod";
import type { RpcRoute } from "@primebrick/sdk";
import { Permission } from "@primebrick/sdk";
import { publicAssetsService } from "../../services/public-assets.js";
import { BytepathError } from "../../services/bytepath.js";

const publishSchema = z.object({
  object_uuid: z.string().uuid(),
  asset_key: z.string().min(1).max(512),
});

const withdrawSchema = z.object({
  asset_uuid: z.string().uuid(),
});

export const publicAssetsActionRoutes: RpcRoute[] = [
  {
    method: "POST",
    path: "/api/v1/actions/publish_immutable_asset",
    permissions: [Permission.AVALON_PUBLISH_ASSET],
    openapi: {
      summary: "Publish an object version as an immutable public asset",
      description:
        "Freezes the object's current scan-clean version onto the anonymous public perimeter under a versioned asset key. The scan gate is fail-closed: only scan_state 'clean' may be published. Published assets never mutate — a re-publish of the same key is a conflict; a changed asset is a new key.",
      tags: ["avalon-public-assets"],
    },
    body: (raw) => publishSchema.parse(raw),
    handler: async (ctx) => {
      const actor = ctx.user?.id ?? "system";
      const r = await publicAssetsService.publishAsset(ctx.body as z.infer<typeof publishSchema>, actor);
      return { asset_uuid: r.asset_uuid, serving_url: r.serving_url };
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/withdraw_public_asset",
    permissions: [Permission.AVALON_WITHDRAW_ASSET],
    openapi: {
      summary: "Withdraw a public asset from the anonymous perimeter",
      description:
        "The admin kill-switch: serving stops immediately, the row survives with status 'withdrawn' — history is preserved, never erased.",
      tags: ["avalon-public-assets"],
    },
    body: (raw) => withdrawSchema.parse(raw),
    handler: async (ctx) => {
      const actor = ctx.user?.id ?? "system";
      const r = await publicAssetsService.withdrawAsset(ctx.body as z.infer<typeof withdrawSchema>, actor);
      return { asset_uuid: r.asset_uuid, status: r.status };
    },
  },
  {
    method: "GET",
    path: "/api/v1/actions/serve_public_asset",
    auth: "public",
    traffic: { ip_only: true },
    openapi: {
      summary: "Serve public asset bytes anonymously",
      description:
        "The mail-client contract: anonymous, repeatable, byte-exact fetch of a published asset by key, with long-cache headers. Unknown and withdrawn keys are an indistinguishable 404 — the plane never enumerates and never confirms existence.",
      tags: ["avalon-public-assets"],
    },
    handler: async (ctx) => {
      const key = ctx.query.get("key") ?? "";
      if (!key) {
        throw new BytepathError(404, "ASSET_NOT_FOUND", "public asset not found");
      }
      const r = await publicAssetsService.serveAsset(key);
      ctx.res.writeHead(200, {
        "Content-Type": r.mime,
        "Content-Length": r.bytes.length,
        // The mail-client cache contract: immutable assets, versioned keys —
        // a year-long cache is correct because the bytes under a key never change.
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
        "Content-SHA256": r.sha256,
      });
      ctx.res.end(r.bytes);
    },
  },
];
