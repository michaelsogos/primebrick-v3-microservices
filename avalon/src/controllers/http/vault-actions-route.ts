/**
 * vault-actions-route — the slice-1 crypto spine RPC surface, declared as
 * RpcRoute[] and served exclusively through makeRpcRouter.
 *
 * WHY ACTIONS AND NOT ENTITY CRUD (deviation ledgered in the plan, evidence-
 * based): the spec's isolation assertions (E1) are the central contract —
 * every query must carry `owner_user_uuid = <caller>` and hidden means the
 * row does not exist. The entity-router machinery has NO row-level ownership
 * scoping today (census: storage's own ACL enforcement is a documented gap),
 * and its generic surface (bulk ops, restore, audit endpoints) is surface
 * area secrets must not carry. Custom RPC is the only correct implementation
 * the platform offers — the deviation is mechanical, not stylistic.
 *
 * ZERO-KNOWLEDGE INVARIANT: every payload here is opaque material produced
 * in the browser — ciphertext blobs and envelopes the server stores and
 * serves but can never open. There is NO password-verification route and
 * there never will be: the server is not an oracle.
 */

import {
  Permission,
  ValidationError,
  type RpcRoute,
} from "@primebrick/sdk";
import { vaultSpineService, type ActivationInput, type EntryInput } from "../../services/vault-spine.js";

function requireUserUuid(ctx: { user?: { id?: string; isSystem?: boolean } | null }): string {
  const id = ctx.user?.id;
  if (!id || ctx.user?.isSystem) {
    throw new ValidationError("the vault belongs to a person — system keys have no vault");
  }
  return id;
}

function activationBody(raw: unknown): ActivationInput {
  const body = raw as Record<string, unknown>;
  for (const key of ["argon2_salt", "argon2_params", "password_envelope", "rsa_pubkey", "rsa_privkey_envelope"]) {
    if (typeof body?.[key] !== "string" || (body[key] as string).length === 0) {
      throw new ValidationError(`Request body must carry ${key}: string — the opaque activation material produced in the browser`);
    }
  }
  const passkey_envelopes = Array.isArray(body.passkey_envelopes) ? body.passkey_envelopes : [];
  for (const pk of passkey_envelopes) {
    if (typeof pk?.credential_id !== "string" || typeof pk?.envelope !== "string") {
      throw new ValidationError("passkey_envelopes entries must be { credential_id, envelope, label? }");
    }
  }
  return {
    argon2_salt: body.argon2_salt as string,
    argon2_params: body.argon2_params as string,
    password_envelope: body.password_envelope as string,
    rsa_pubkey: body.rsa_pubkey as string,
    rsa_privkey_envelope: body.rsa_privkey_envelope as string,
    passkey_envelopes: passkey_envelopes as ActivationInput["passkey_envelopes"],
  };
}

function passkeyEnrollBody(raw: unknown): { credential_id: string; envelope: string; label?: string } {
  const body = raw as Record<string, unknown>;
  for (const key of ["credential_id", "envelope"]) {
    if (typeof body?.[key] !== "string" || (body[key] as string).length === 0) {
      throw new ValidationError(`Request body must carry ${key}: string — the opaque envelope material produced in the browser`);
    }
  }
  const out: { credential_id: string; envelope: string; label?: string } = {
    credential_id: body.credential_id as string,
    envelope: body.envelope as string,
  };
  if (typeof body.label === "string" && body.label.length > 0) out.label = body.label;
  return out;
}

function entryBody(raw: unknown): EntryInput {
  const body = raw as Record<string, unknown>;
  for (const key of ["entry_type", "ciphertext", "cek_envelope"]) {
    if (typeof body?.[key] !== "string" || (body[key] as string).length === 0) {
      throw new ValidationError(`Request body must carry ${key}: string`);
    }
  }
  return {
    entry_type: body.entry_type as string,
    ciphertext: body.ciphertext as string,
    cek_envelope: body.cek_envelope as string,
  };
}

function uuidBody(raw: unknown): { uuid: string } {
  const body = raw as Record<string, unknown>;
  if (typeof body?.uuid !== "string" || body.uuid.length < 30) {
    throw new ValidationError("Request body must be { uuid }");
  }
  return { uuid: body.uuid };
}

function entryUpdateBody(raw: unknown): EntryInput & { uuid: string } {
  return { ...entryBody(raw), ...uuidBody(raw) };
}

const OPAQUE = { type: "string", description: "base64 opaque material — sealed/wrapped in the browser, never openable server-side" } as const;

export const vaultActionRoutes: RpcRoute[] = [
  {
    method: "POST",
    path: "/api/v1/actions/vault_activate",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Activate the caller's vault",
      description:
        "One-time activation: stores the opaque key material produced in the browser (argon2 salt+params, password envelope, RSA keypair envelope, optional passkey envelopes). 409 on reactivation — envelopes are write-once because overwriting them would destroy the vault irrecoverably.",
      tags: ["vault"],
      requestSchema: {
        type: "object",
        required: ["argon2_salt", "argon2_params", "password_envelope", "rsa_pubkey", "rsa_privkey_envelope"],
        properties: {
          argon2_salt: OPAQUE,
          argon2_params: { type: "string", description: "JSON versioned KDF parameters" },
          password_envelope: OPAQUE,
          rsa_pubkey: { type: "string", description: "public key — plaintext by construction" },
          rsa_privkey_envelope: OPAQUE,
          passkey_envelopes: { type: "array", items: { type: "object" } },
        },
      },
    },
    body: activationBody,
    handler: async (ctx) => {
      const userUuid = requireUserUuid(ctx);
      return vaultSpineService.activate(userUuid, ctx.user?.idp_username ?? userUuid, ctx.body as ActivationInput);
    },
  },
  {
    method: "GET",
    path: "/api/v1/actions/vault_key_material",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Read the caller's unlock material",
      description:
        "The envelopes, salt and KDF parameters the browser needs to attempt an unlock — owner-only, opaque to everyone including the server itself. Null when the vault is not activated yet.",
      tags: ["vault"],
    },
    handler: async (ctx) => {
      const userUuid = requireUserUuid(ctx);
      return { key_material: await vaultSpineService.keyMaterial(userUuid) };
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/vault_passkey_enroll",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Enroll a passkey envelope",
      description:
        "Stores a new passkey envelope after the browser-side step-up ceremony (master password re-proven locally, PRF ceremony against the authenticator). Max 5 per user, one per credential — both enforced as hard 409s.",
      tags: ["vault"],
      requestSchema: {
        type: "object",
        required: ["credential_id", "envelope"],
        properties: {
          credential_id: { type: "string", description: "base64 credential id — the enrollment key, not a secret" },
          envelope: OPAQUE,
          label: { type: "string" },
        },
      },
    },
    body: passkeyEnrollBody,
    handler: async (ctx) => {
      const userUuid = requireUserUuid(ctx);
      return vaultSpineService.passkeyEnroll(userUuid, ctx.body as { credential_id: string; envelope: string; label?: string });
    },
  },
  {
    method: "GET",
    path: "/api/v1/actions/vault_entries_list",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "List the caller's entries",
      description:
        "Every entry the caller owns — ciphertext blobs and wrapped content keys, never plaintext (the server holds none). Rows outside the caller's ownership do not exist in this list by query construction.",
      tags: ["vault"],
    },
    handler: async (ctx) => {
      const userUuid = requireUserUuid(ctx);
      return { entries: await vaultSpineService.entriesList(userUuid) };
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/vault_entries_get",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Read one entry",
      description:
        "Single owner-scoped fetch — 404 both for a missing uuid and for someone else's entry: hidden means nonexistent, never an existence oracle.",
      tags: ["vault"],
      requestSchema: { type: "object", required: ["uuid"], properties: { uuid: { type: "string", format: "uuid" } } },
    },
    body: uuidBody,
    handler: async (ctx) => {
      const userUuid = requireUserUuid(ctx);
      return { entry: await vaultSpineService.entriesGet(userUuid, (ctx.body as { uuid: string }).uuid) };
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/vault_entries_create",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Create an entry",
      description: "Stores the AEAD-sealed document and the wrapped per-entry content key exactly as produced in the browser.",
      tags: ["vault"],
      requestSchema: {
        type: "object",
        required: ["entry_type", "ciphertext", "cek_envelope"],
        properties: { entry_type: { type: "string" }, ciphertext: OPAQUE, cek_envelope: OPAQUE },
      },
    },
    body: entryBody,
    handler: async (ctx) => {
      const userUuid = requireUserUuid(ctx);
      return { entry: await vaultSpineService.entriesCreate(userUuid, ctx.body as EntryInput) };
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/vault_entries_update",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Update an entry",
      description: "Replaces the sealed document — revision increments; owner-scoped (404 across owners).",
      tags: ["vault"],
      requestSchema: {
        type: "object",
        required: ["uuid", "entry_type", "ciphertext", "cek_envelope"],
        properties: { uuid: { type: "string", format: "uuid" }, entry_type: { type: "string" }, ciphertext: OPAQUE, cek_envelope: OPAQUE },
      },
    },
    body: entryUpdateBody,
    handler: async (ctx) => {
      const userUuid = requireUserUuid(ctx);
      const body = ctx.body as EntryInput & { uuid: string };
      return { entry: await vaultSpineService.entriesUpdate(userUuid, body.uuid, body) };
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/vault_entries_delete",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Delete an entry",
      description: "Soft delete — owner-scoped (404 across owners).",
      tags: ["vault"],
      requestSchema: { type: "object", required: ["uuid"], properties: { uuid: { type: "string", format: "uuid" } } },
    },
    body: uuidBody,
    handler: async (ctx) => {
      const userUuid = requireUserUuid(ctx);
      return vaultSpineService.entriesDelete(userUuid, (ctx.body as { uuid: string }).uuid);
    },
  },
];
