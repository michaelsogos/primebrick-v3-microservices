/**
 * S3 credential lifecycle action routes — issuance and governance transitions.
 * Controllers are thin: auth + validation from the factory, ONE service call,
 * transport response only. CredentialError carries status + internal_code —
 * the SDK error mapper turns it into the exact RFC 7807 response.
 */
import { z } from "zod";
import type { RpcRoute, AuthUser } from "@primebrick/sdk";
import { Permission } from "@primebrick/sdk";
import { credentialService, type ActorContext } from "../../services/credentials.js";

const issueSchema = z.object({
  label: z.string().min(1).max(255),
  permissions: z.array(z.string().min(1)).min(1),
  namespace_code: z.string().min(1).max(80).optional(),
  expires_at: z.string().datetime().optional(),
});

const suspendSchema = z.object({
  uuid: z.string().uuid(),
  reason: z.string().min(1).max(200),
});

function actorCtxOf(ctx: { user?: AuthUser | null }): ActorContext {
  const u = ctx.user;
  return {
    actor: u?.idp_username ?? u?.id ?? "unknown",
    orgUuid: u?.org_uuid ?? null,
    permissions: u?.permissions ? Array.from(u.permissions) : [],
    isAdmin: u?.isAdmin === true,
  };
}

export const credentialActionRoutes: RpcRoute[] = [
  {
    method: "POST",
    path: "/api/v1/actions/issue_s3_credential",
    permissions: [Permission.STORAGE_S3_CREDENTIAL_CREATE_SINGLE],
    openapi: {
      summary: "Issue an M2M S3 credential",
      description:
        "Generates the access_key/secret_key pair server-side. The secret is returned exactly once in this response — it is never retrievable again by any means (recovery is rotation-only). The credential IS the machine actor: it never impersonates a user, carries only storage.* permissions the creator holds (admin exempt), and is stored FLE-sealed.",
      tags: ["storage-credentials"],
    },
    body: (raw) => issueSchema.parse(raw),
    handler: async (ctx) => {
      const input = ctx.body as z.infer<typeof issueSchema>;
      const r = await credentialService.issue({ ...input, actorCtx: actorCtxOf(ctx) });
      return {
        uuid: r.uuid,
        access_key_id: r.access_key_id,
        secret_key: r.secret_key,
        expires_at: r.expires_at,
      };
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/suspend_s3_credential",
    permissions: [Permission.STORAGE_S3_CREDENTIAL_UPDATE_SINGLE],
    openapi: {
      summary: "Suspend an S3 credential",
      description:
        "Service-layer guarded lifecycle transition: active → suspended with a closed reason vocabulary (precaution/abuse_suspected/owner_request). Suspended credentials are rejected on every S3 operation. Revoked is terminal — no transition out of it.",
      tags: ["storage-credentials"],
    },
    body: (raw) => suspendSchema.parse(raw),
    handler: async (ctx) => {
      const input = ctx.body as z.infer<typeof suspendSchema>;
      return credentialService.suspend(input);
    },
  },
];
