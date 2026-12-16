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

const issueEntitySchema = z.object({
  label: z.string().min(1).max(255),
  permissions: z.array(z.string().min(1)).min(1),
  namespace_uuid: z.string().uuid().nullish(),
  namespace_code: z.string().min(1).max(80).optional(),
  expires_at: z.string().datetime().nullish(),
});

/** Issuance IS `create.single` for s3_credential — the wire shape is the
 *  canonical `{ entity }` envelope every create surface posts. */
const issueSchema = z.object({
  entity: issueEntitySchema,
});

const rotateSchema = z.object({
  uuid: z.string().uuid(),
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
    entity_op: {
      entity: "s3_credential",
      op: "issue",
      // Issuance IS the birth of a credential: it claims create.single —
      // the naked entity create is physically unregistered (no `create`
      // permission on the entity decl), so server-side generation is the
      // ONLY way a credential can ever come to exist. The form surface
      // dispatches here through the served meta endpoint contract.
      crud_action: "create.single",
      // Display-once result channel: the response carries the secret
      // exactly once — the remote sheet is the only surface it renders on.
      result_sheet: "storage.credential_secret",
    },
    openapi: {
      summary: "Issue an M2M S3 credential",
      description:
        "Generates the access_key/secret_key pair server-side. The secret is returned exactly once in this response — it is never retrievable again by any means (recovery is rotation-only). The credential IS the machine actor: it never impersonates a user, carries only storage.* permissions the creator holds (admin exempt), and is stored FLE-sealed.",
      tags: ["storage-credentials"],
    },
    body: (raw) => issueSchema.parse(raw),
    handler: async (ctx) => {
      const input = (ctx.body as z.infer<typeof issueSchema>).entity;
      const r = await credentialService.issue({
        label: input.label,
        permissions: input.permissions,
        ...(input.namespace_uuid ? { namespace_uuid: input.namespace_uuid } : {}),
        ...(input.namespace_code ? { namespace_code: input.namespace_code } : {}),
        ...(input.expires_at ? { expires_at: input.expires_at } : {}),
        actorCtx: actorCtxOf(ctx),
      });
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
    path: "/api/v1/actions/rotate_s3_credential",
    permissions: [Permission.STORAGE_S3_CREDENTIAL_UPDATE_SINGLE],
    entity_op: {
      entity: "s3_credential",
      op: "rotate",
      cta: {
        icon: "refresh-ccw",
        color: "warning",
        // Entity-scoped keys — the module-wide synthesized fallback
        // (`storage.actions.rotate`) would collide the moment a second
        // storage entity ever rotates anything.
        translation_key: "storage.entities.s3_credential.actions.rotate",
        confirm_key: "storage.entities.s3_credential.actions.rotate_confirm",
        busy_key: "storage.entities.s3_credential.actions.rotating",
      },
      // Rotation IS the recovery path — its response carries the new secret
      // exactly once, rendered on the same display-once sheet as issuance.
      result_sheet: "storage.credential_secret",
    },
    openapi: {
      summary: "Rotate an S3 credential's secret",
      description:
        "The only recovery path: the old secret dies immediately, the new one is returned exactly once in this response — never retrievable again. The access_key_id and all grants survive: the machine identity is stable, only the secret rotates. Revoked is terminal.",
      tags: ["storage-credentials"],
    },
    body: (raw) => rotateSchema.parse(raw),
    handler: async (ctx) => {
      const input = ctx.body as z.infer<typeof rotateSchema>;
      const r = await credentialService.rotate(input);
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
