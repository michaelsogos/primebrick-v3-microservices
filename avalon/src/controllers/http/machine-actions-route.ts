/**
 * Machine bytepath surface — the service-authenticated write/read entry point
 * for bricks (arch-compliance-center-document-generation T2 — "stessa meccanica
 * multipart, entry point diversi", ratifica utente 2026-12-23).
 *
 * Why `auth: "public"` is not a hole: avalon's HTTP server runs internal
 * provenance in enforce mode — unsigned traffic never reaches this router
 * (401 AUTH_SIGNATURE_MISSING at the transport edge). The real gate is the
 * verified proof-of-possession signature, and the caller's identity is the
 * VERIFIED signer (`x-pb-service`): the signature only validates under the
 * claimed service's key, so the claim is possession-proven by construction.
 *
 * Enforcement is physical, never verbal:
 *   - human traffic is refused outright (a user context on this surface is a
 *     category error — users have their own surface)
 *   - the destination drive is ALWAYS `protected-<caller-service>`, derived
 *     from the verified signer — the caller cannot even NAME a namespace,
 *     so writing outside one's own drive is unrepresentable
 *   - reads are existence-hiding across brick boundaries: a brick probing
 *     another brick's object learns exactly what a nonexistent object teaches
 *
 * The byte machinery is the shared one: the tickets minted here are consumed
 * by the same `upload_object`/`download_object` endpoints the user path uses —
 * same scan gates, same single-use capability shape, zero pipeline duplication.
 *
 * Thin controller: auth + validation come from the factory, ONE service call
 * per handler, transport response only. BytepathError carries status +
 * internal_code — the SDK error mapper turns it into the RFC 7807 response.
 */
import { z } from "zod";
import type { RpcRoute } from "@primebrick/sdk";
import { bytepathService, BytepathError } from "../../services/bytepath.js";
import { machineDrivesService } from "../../services/machine-drives.js";

// Strict envelopes: any extra key — `namespace_uuid` above all — is a rejected
// injection attempt, never silently ignored input. The caller's drive is
// derived, never chosen, so nominating one is definitionally an attack or a
// bug; both deserve a loud 4xx, not quiet absorption.
const machineUploadInitSchema = z
  .object({
    key: z.string().min(1).max(1024),
    mime: z.string().min(1).max(255),
    // ext-json contract: wire integers arrive as bigint (actions-route precedent).
    size_bytes: z.preprocess((v) => (typeof v === "bigint" ? Number(v) : v), z.number().int().min(0)),
  })
  .strict();

const machineDownloadInitSchema = z
  .object({
    object_uuid: z.string().uuid(),
  })
  .strict();

/** The verified machine caller — or a thrown refusal. Human traffic anywhere
 *  on this surface is refused: `ctx.user` populates exactly when the request
 *  carried x-user identity (the optional-auth machinery), and a missing
 *  signer means the transport edge was misconfigured — both fail closed. */
function machineCaller(ctx: { user?: { id?: string }; req: { headers: Record<string, unknown> } }): string {
  if (ctx.user?.id) {
    throw new BytepathError(403, "MACHINE_SURFACE_ONLY", "this surface serves service-to-service traffic only — users have their own bytepath");
  }
  if (typeof ctx.req.headers["x-user-id"] === "string") {
    throw new BytepathError(403, "MACHINE_SURFACE_ONLY", "user identity headers never belong on the machine surface");
  }
  const service = ctx.req.headers["x-pb-service"];
  if (typeof service !== "string" || service.length === 0) {
    throw new BytepathError(401, "PROVENANCE_IDENTITY_MISSING", "verified signer identity absent — the transport edge must never forward this");
  }
  return service;
}

export const machineBytepathActionRoutes: RpcRoute[] = [
  {
    method: "POST",
    path: "/api/v1/actions/machine_upload_init",
    auth: "public",
    traffic: { class: "internal" },
    openapi: {
      summary: "Mint a single-use upload ticket for the caller brick's own drive",
      description:
        "Service-authenticated bytepath entry point. The destination namespace is derived from the verified signer — always protected-<service>, JIT-provisioned at first write — never caller input. The ticket is consumed by the shared upload_object endpoint: identical scan-gated byte pipeline as the user path.",
      tags: ["avalon-machine-bytepath"],
    },
    body: (raw) => machineUploadInitSchema.parse(raw),
    handler: async (ctx) => {
      const service = machineCaller(ctx);
      const actor = `service:${service}`;
      const input = ctx.body as z.infer<typeof machineUploadInitSchema>;
      const ns = await machineDrivesService.ensureModuleNamespace(service, actor);
      const r = await bytepathService.initUpload({ namespace_uuid: ns.uuid, key: input.key, mime: input.mime, size_bytes: input.size_bytes }, actor, null, null, []);
      return {
        upload_url: `/api/v1/actions/upload_object?ticket=${r.ticket}`,
        ticket: r.ticket,
        expires_at: r.expires_at.toISOString(),
      };
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/machine_download_init",
    auth: "public",
    traffic: { class: "internal" },
    openapi: {
      summary: "Mint a single-use download ticket for an object in the caller brick's own drive",
      description:
        "Service-authenticated bytepath read. The object must live in the caller's own protected-<service> drive — cross-brick probes are existence-hiding 404, indistinguishable from a nonexistent object. The serving gate (scan-clean or nothing) applies unchanged.",
      tags: ["avalon-machine-bytepath"],
    },
    body: (raw) => machineDownloadInitSchema.parse(raw),
    handler: async (ctx) => {
      const service = machineCaller(ctx);
      const actor = `service:${service}`;
      const input = ctx.body as z.infer<typeof machineDownloadInitSchema>;
      const ownership = await machineDrivesService.owningModuleOfObject(input.object_uuid, actor);
      if (!ownership.found || ownership.owning_module !== service) {
        // Existence-hiding across brick boundaries — bytepath.ts:573-575 doctrine:
        // the probe must never learn the object exists.
        throw new BytepathError(404, "OBJECT_NOT_FOUND", "object not found");
      }
      const r = await bytepathService.initDownload(input.object_uuid, actor, null);
      return {
        download_url: `/api/v1/actions/download_object?ticket=${r.ticket}`,
        ticket: r.ticket,
        expires_at: r.expires_at.toISOString(),
      };
    },
  },
];
