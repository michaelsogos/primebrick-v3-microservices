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
import { VaultEntriesService, VaultEntryError } from "../../services/vault-entries.js";

/** The write envelope — the canonical `{ entity }` shape every governed
 *  create surface posts (the host form machinery always posts this envelope,
 *  EntityFormSurface contract). `ciphertext` is the write-only input FIELD:
 *  the operator types the plaintext into the writable-blank and the action
 *  seals it before anything else touches it — the field NAME is the avalon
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
    permissions: [Permission.AVALON_VAULT_ENTRY_CREATE_SINGLE],
    entity_op: {
      entity: "vault_entry",
      op: "write",
      // Birth IS rotation IS one operation: it claims create.single — the
      // naked entity create/update are physically unregistered, so the
      // governed sealing path is the ONLY way secret material reaches rest.
      // (crud_action routes never synthesize a row CTA by design — the
      // row-level rotation entry point is the rotate_vault_entry route.)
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
      return executeWrite(input, actorOf(ctx));
    },
  },
];

const historySchema = z.object({
  entity: z.object({
    key: z.string().min(2).max(200),
    scope: z.string().min(1).max(100).optional(),
  }),
});

/** Shared ceremony execution — ONE write machinery for both surfaces
 *  (write IS rotation, D-V3-1: no divergent rotation path exists or ever
 *  will). Returns the response payload; the generated value rides it
 *  exactly once when the server minted it. */
async function executeWrite(input: z.infer<typeof writeEntitySchema>, actor: string) {
  const plaintext = input.ciphertext ?? generateSecret();
  const r = await service.writeEntry({
    key: input.key,
    plaintext,
    scope: input.scope,
    actor,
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
}

vaultWriteRoutes.push(
  {
    // The row-level rotation entry point (arch-object-storage S-VAULT G4).
    // WHY a distinct endpoint when write IS rotation: the platform contract
    // — a crud_action route can never synthesize a row CTA (no doppia CTA),
    // so the rotate row action needs its own backing route — and the intent
    // boundary is REAL value, not theater: rotation requires the key to
    // already exist, so a typo in the key name can never splinter a new
    // secret server-side. Same schema, same service path, same response —
    // the two surfaces are one machinery with two intent declarations.
    method: "POST",
    path: "/api/v1/actions/rotate_vault_entry",
    permissions: [Permission.AVALON_VAULT_ENTRY_CREATE_SINGLE],
    entity_op: {
      entity: "vault_entry",
      op: "rotate",
      cta: {
        icon: "refresh-cw",
        color: "warning",
        translation_key: "avalon.entities.vault_entry.actions.rotate",
      },
    },
    openapi: {
      summary: "Rotate an existing vault secret",
      description:
        "Rotation of an existing key — the key MUST already exist (birth through rotation is rejected: a typo can never splinter a new secret server-side). Same write machinery, same revision chain: the write allocates revision+1, seals before persistence, publishes the convergence hint. With generate:true the server mints a high-entropy value returned exactly once.",
      tags: ["vault_entries"],
    },
    body: (raw) => writeSchema.parse(raw),
    handler: async (ctx) => {
      const input = (ctx.body as z.infer<typeof writeSchema>).entity;
      const existing = await service.readHistory({ key: input.key, scope: input.scope });
      if (existing.length === 0) {
        throw new VaultEntryError(409, "VAULT_ROTATE_UNKNOWN_KEY", `rotate requires an existing key — '${input.key}' has no revisions; birth rides write_vault_entry. A typo here would have splintered a new secret: rejected by construction`);
      }
      return executeWrite(input, actorOf(ctx));
    },
  },
  {
    // The rotation-history drill-in (arch-object-storage S-VAULT G3) — the
    // backing route the meta row action synthesizes from (enforcement: every
    // custom action is route-backed by construction). The immutable append-only
    // revision rows ARE the audit — this narrow read serves the chain newest
    // first; material can never ride it because ciphertext is write-only and
    // plaintext exists nowhere.
    method: "POST",
    path: "/api/v1/actions/vault_entry_history",
    permissions: [Permission.AVALON_VAULT_ENTRY_READ_ALL],
    entity_op: {
      entity: "vault_entry",
      op: "history",
      cta: {
        icon: "history",
        color: "neutral",
        translation_key: "avalon.entities.vault_entry.actions.history",
      },
    },
    openapi: {
      summary: "Read the rotation history of a vault key",
      description:
        "The immutable append-only revision chain IS the audit: every write is a revision, who wrote it and when, newest first. Values never ride this surface — ciphertext is write-only by construction and plaintext exists nowhere.",
      tags: ["vault_entries"],
    },
    body: (raw) => historySchema.parse(raw),
    handler: async (ctx) => {
      const input = (ctx.body as z.infer<typeof historySchema>).entity;
      const rows = await service.readHistory({ key: input.key, scope: input.scope });
      return { rows };
    },
  },
);

function generateSecret(): string {
  // 256 bits of entropy, base64url — the same generation shape the s3
  // credential secrets use; rotation-friendly (no alphabet surprises).
  return randomBytes(32).toString("base64url");
}

function actorOf(ctx: { user?: AuthUser | null }): string {
  return ctx.user?.idp_username ?? ctx.user?.id ?? "unknown";
}
