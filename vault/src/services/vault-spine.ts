/**
 * VaultSpineService — zero-knowledge user vault, slice 1 crypto spine.
 * Owning entity: entries — the vault exists to serve them.
 *
 * ZERO-KNOWLEDGE INVARIANT (ratified architecture, plan 3.3/3.4): this
 * service NEVER sees plaintext content and NEVER sees key material in
 * open form. Everything it stores and serves is opaque envelopes and
 * AEAD-sealed blobs produced inside the user's browser. There is no
 * password-verification endpoint BY CONSTRUCTION — the server is not an
 * oracle: the AEAD unwrap in the browser is the only test of the master
 * password, so nothing here can distinguish a right guess from a wrong one.
 *
 * ROW ISOLATION IS QUERY-LEVEL, never UI-level: every read/write carries
 * `owner_user_uuid = <caller>` inside the query — a row outside the
 * caller's ownership does not exist as far as they can tell (hidden =
 * absence, ratified model). There is no code path that projects entries
 * across owners, and slice 1 has no admin bypass on entries BY DESIGN.
 *
 * Doctrine (dal-pg domain-service doc): reads/writes via `this.svc`/
 * `this.svcFor(Entity)` code-authored DSL doors — never hand SQL.
 */
import { DomainService, field, Filter } from "@primebrick/dal-pg";
import { entityActor } from "../db/entity-repo.js";
import { VaultEntryEntity } from "../domain/entities/vault_entry_entity.js";
import { UserKeyEntity } from "../domain/entities/user_key_entity.js";
import { PasskeyEnvelopeEntity } from "../domain/entities/passkey_envelope_entity.js";

export class VaultSpineError extends Error {
  /** Machine code surfaced in the RFC 7807 body — the http-server fallthrough
   *  maps any error carrying `internal_code` to its declared `status`. */
  readonly internal_code: string;
  constructor(
    public status: number,
    internalCode: string,
    message: string,
  ) {
    super(message);
    this.name = "VaultSpineError";
    this.internal_code = internalCode;
  }
}

export interface ActivationInput {
  argon2_salt: string;
  argon2_params: string;
  password_envelope: string;
  rsa_pubkey: string;
  rsa_privkey_envelope: string;
  passkey_envelopes?: { credential_id: string; envelope: string; label?: string }[];
}

export interface EntryInput {
  entry_type: string;
  ciphertext: string;
  cek_envelope: string;
}

/** Wire shape — ciphertext material MUST be served to the owner client (the
 *  browser is the decryptor); owner identity/uuid internals never leave. */
const ENTRY_WIRE_KEYS = ["uuid", "entry_type", "scope", "ciphertext", "cek_envelope", "entry_revision", "created_at", "updated_at"] as const;

function toWire(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([k]) => (ENTRY_WIRE_KEYS as readonly string[]).includes(k)));
}

export class VaultSpineService extends DomainService<VaultEntryEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: VaultEntryEntity,
      actor: entityActor,
      list: {
        // searchableKeys EMPTY is the zero-knowledge truth: nothing in the row is
        // meaningfully searchable server-side — content is ciphertext by construction.
        searchableKeys: [],
        filterableKeys: new Set(["uuid", "owner_user_uuid"]),
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }

  // ── activation / key material ────────────────────────────────────────────

  /** One-time activation — 409 on reactivation: the envelopes are the vault,
   *  overwriting them would destroy the user's data irrecoverably. */
  async activate(userUuid: string, ownerUsername: string, input: ActivationInput): Promise<{ activated: true }> {
    const existing = await this.svcFor(UserKeyEntity as never).find<{ uuid?: string }>(null, {
      filters: [Filter.fieldValue(field(UserKeyEntity, "user_uuid"), "=", userUuid)],
      throwIfNotFound: false,
    });
    if (existing) {
      throw new VaultSpineError(409, "VAULT_ALREADY_ACTIVATED", "vault already activated for this user — envelopes are write-once by construction");
    }
    await this.svcFor(UserKeyEntity as never).create({
      user_uuid: userUuid,
      owner_username: ownerUsername,
      argon2_salt: input.argon2_salt,
      argon2_params: input.argon2_params,
      password_envelope: input.password_envelope,
      rsa_pubkey: input.rsa_pubkey,
      rsa_privkey_envelope: input.rsa_privkey_envelope,
      key_version: 1,
      status: "active",
    } as never);
    for (const pk of input.passkey_envelopes ?? []) {
      await this.svcFor(PasskeyEnvelopeEntity as never).create({
        user_uuid: userUuid,
        credential_id: pk.credential_id,
        envelope: pk.envelope,
        label: pk.label ?? null,
      } as never);
    }
    return { activated: true };
  }

  /** The unlock material — envelopes+salt+params, served ONLY to the owner.
   *  Opaque without the secrets, yet isolation stays query-level on principle. */
  async keyMaterial(userUuid: string): Promise<Record<string, unknown> | null> {
    const row = await this.svcFor(UserKeyEntity as never).find<Record<string, unknown>>(null, {
      filters: [Filter.fieldValue(field(UserKeyEntity, "user_uuid"), "=", userUuid)],
      throwIfNotFound: false,
    });
    if (!row) return null;
    const passkeyRows = await this.svcFor(PasskeyEnvelopeEntity as never).query<Record<string, unknown>>(null, {
      filters: [Filter.fieldValue(field(PasskeyEnvelopeEntity, "user_uuid"), "=", userUuid)],
    });
    return {
      argon2_salt: row.argon2_salt,
      argon2_params: row.argon2_params,
      password_envelope: row.password_envelope,
      rsa_pubkey: row.rsa_pubkey,
      rsa_privkey_envelope: row.rsa_privkey_envelope,
      key_version: row.key_version,
      status: row.status,
      passkey_envelopes: (passkeyRows ?? []).map((p) => ({
        credential_id: p.credential_id,
        envelope: p.envelope,
        label: p.label ?? null,
      })),
    };
  }

  // ── entries — every query owner-scoped, no exceptions ────────────────────

  async entriesList(ownerUserUuid: string): Promise<Record<string, unknown>[]> {
    const rows = await this.svc.query<Record<string, unknown>>(null, {
      filters: [Filter.fieldValue(field(VaultEntryEntity, "owner_user_uuid"), "=", ownerUserUuid)],
    });
    return (rows ?? []).map((r) => toWire(r));
  }

  /** Full row incl. optimistic-lock version — internal only, never wire-shaped. */
  private async rowForOwner(ownerUserUuid: string, uuid: string): Promise<Record<string, unknown>> {
    const row = await this.svc.find<Record<string, unknown>>(null, {
      filters: [
        Filter.fieldValue(field(VaultEntryEntity, "uuid"), "=", uuid),
        Filter.fieldValue(field(VaultEntryEntity, "owner_user_uuid"), "=", ownerUserUuid),
      ],
      throwIfNotFound: false,
    });
    if (!row) {
      // hidden = absence: not "forbidden", NONEXISTENT — the same answer an
      // attacker gets for a made-up uuid (no existence oracle).
      throw new VaultSpineError(404, "VAULT_ENTRY_NOT_FOUND", "entry not found");
    }
    return row;
  }

  async entriesGet(ownerUserUuid: string, uuid: string): Promise<Record<string, unknown>> {
    return toWire(await this.rowForOwner(ownerUserUuid, uuid));
  }

  async entriesCreate(ownerUserUuid: string, input: EntryInput): Promise<Record<string, unknown>> {
    const created = (await this.svc.create({
      owner_user_uuid: ownerUserUuid,
      scope: "personal",
      entry_type: input.entry_type,
      ciphertext: input.ciphertext,
      cek_envelope: input.cek_envelope,
      entry_revision: 1,
    } as never)) as Record<string, unknown>;
    return toWire(created);
  }

  async entriesUpdate(ownerUserUuid: string, uuid: string, input: EntryInput): Promise<Record<string, unknown>> {
    const current = await this.rowForOwner(ownerUserUuid, uuid);
    const updated = (await this.svc.update(uuid, {
      version: BigInt(current.version as number | bigint),
      entry_type: input.entry_type,
      ciphertext: input.ciphertext,
      cek_envelope: input.cek_envelope,
      entry_revision: ((current.entry_revision as number) ?? 1) + 1,
    } as never)) as Record<string, unknown>;
    return toWire(updated);
  }

  async entriesDelete(ownerUserUuid: string, uuid: string): Promise<{ deleted: true }> {
    const current = await this.rowForOwner(ownerUserUuid, uuid); // 404 if not the owner's — hidden means nonexistent
    await this.svc.delete(uuid, BigInt(current.version as number | bigint));
    return { deleted: true };
  }
}

export const vaultSpineService = new VaultSpineService();
