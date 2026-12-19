/**
 * Vault write surface — the ONE governed action for secret birth/rotation
 * (arch-vault-kms V3, ratified design D-V3-1: "write IS rotation — there is
 * no separate rotate operation; versioning IS rotation").
 *
 * s3_credential precedent: the action claims `create.single` via crud_action,
 * the naked entity create is physically unregistered — server-side sealing
 * is the ONLY way secret material can ever reach rest. The plaintext rides
 * the request once and is never readable back through any shape: the entity
 * browse serves key/scope/revision/audit metadata only, ciphertext is
 * writeMode:"only" — excluded from the SQL projection itself.
 *
 * Thin controller: auth + validation from the factory, ONE service call,
 * transport response only. VaultEntryError carries status + internal_code —
 * the SDK error mapper turns it into the exact RFC 7807 response.
 */
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { RpcRoute, AuthUser } from "@primebrick/sdk";
import { Permission } from "@primebrick/sdk";
import { VaultEntriesService } from "../../services/vault-entries.js";

/** The write envelope — the canonical `{ entity }` shape every governed
 *  create surface posts (the host form machinery always posts this envelope,
 *  EntityFormSurface contract). `ciphertext` is the write-only input FIELD:
 *  the operator types the plaintext into the writable-blank and the action
 *  seals it before anything else touches it — the field NAME is the storage
 *  truth (what rests), never the transport content (s3_credential
 *  rotate-in-form precedent: `secret_key_ciphertext` carries the typed
 *  plaintext exactly the same way). */
const writeEntitySchema = z
  .object({
    key: z.string().min(2).max(200),
    scope: z.string().min(1).max(100).optional(),
    ciphertext: z.string().min(1).max(4096).optional(),
    generate: z.boolean().optional(),
  })
  .refine((e) => (e.ciphertext !== undefined) !== (e.generate === true), {
    message: "exactly one of ciphertext or generate must be given — a hand-typed secret or a server-generated one, never both, never neither",
  });

const writeSchema = z.object({
  entity: writeEntitySchema,
});

const service = new VaultEntriesService();

export const vaultWriteRoutes: RpcRoute[] = [
  {
    method: "POST",
    path: "/api/v1/actions/write_vault_entry",
    permissions: [Permission.STORAGE_VAULT_ENTRY_CREATE_SINGLE],
    entity_op: {
      entity: "vault_entry",
      op: "write",
      // Birth IS rotation IS one operation: it claims create.single — the
      // naked entity create/update are physically unregistered, so the
      // governed sealing path is the ONLY way secret material reaches rest.
      crud_action: "create.single",
    },
    openapi: {
      summary: "Write a vault secret (birth or rotation)",
      description:
        "Write IS rotation — versioning is rotation, so one operation covers both: the write allocates a new revision, seals the value BEFORE persistence (plaintext never reaches rest in any shape), and publishes the vault.rotated hint the fleet converges on without restarts. With generate:true the server mints a high-entropy value returned exactly once in this response — never retrievable again. The plaintext is never readable back through any API shape by construction.",
      tags: ["vault_entries"],
    },
    body: (raw) => writeSchema.parse(raw),
    handler: async (ctx) => {
      const input = (ctx.body as z.infer<typeof writeSchema>).entity;
      const plaintext = input.ciphertext ?? generateSecret();
      const r = await service.writeEntry({
        key: input.key,
        plaintext,
        scope: input.scope,
        actor: actorOf(ctx),
      });
      const out: Record<string, unknown> = {
        key: input.key,
        scope: input.scope ?? "global",
        revision: r.revision,
      };
      // Display-once — the generated value exists in exactly one response
      // in the universe; operator-provided values are never echoed back.
      if (input.generate === true) out.generated_value = plaintext;
      return out;
    },
  },
];

function generateSecret(): string {
  // 256 bits of entropy, base64url — the same generation shape the s3
  // credential secrets use; rotation-friendly (no alphabet surprises).
  return randomBytes(32).toString("base64url");
}

function actorOf(ctx: { user?: AuthUser | null }): string {
  return ctx.user?.idp_username ?? ctx.user?.id ?? "unknown";
}
