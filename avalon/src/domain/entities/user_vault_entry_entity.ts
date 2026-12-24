import {
  Entity,
  Key,
  Column,
  type UUID,
  EntityBase,
  Auditable,
  Deletable,
  AuditTrail,
} from "@primebrick/dal-pg";

/**
 * entries — vault entries (zero-knowledge user vault, slice 1: personal scope).
 *
 * TOTAL ENCRYPTION (ratified Q4): the whole entry document — service name
 * included — lives inside `ciphertext` as ONE AEAD-sealed blob. There are
 * NO plaintext content columns BY CONSTRUCTION: not the name, not the
 * username, not the secret, not the notes. What remains plaintext is
 * operational metadata only (type, timestamps, scope, revision) — the
 * minimum the server needs to serve rows without ever reading them.
 *
 * `ciphertext`/`cek_envelope` MUST be served to the authorized client —
 * the browser is the decryptor (the write-only projection pattern of the
 * operational secrets vault does NOT apply here: that one is server-custody,
 * this one is zero-knowledge — opposite worlds, census-ledgered).
 *
 * CEK per entry (ratified): the content key is generated per entry and
 * wrapped by the space key — rotation of an entry re-wraps one envelope,
 * never the vault. Slice 1 personal scope: wrapped by the UK directly.
 *
 * hidden = ABSENCE of rows: entries outside the caller's ownership are
 * never served — the isolation is query-level, not UI-level.
 */
@Entity("entries", "vault")
@AuditTrail()
export class UserVaultEntryEntity extends Deletable(Auditable(EntityBase)) {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  /** Owner — slice 1 personal scope IS the row isolation boundary. */
  @Column({ pgType: "uuid", nullable: false })
  owner_user_uuid!: UUID;

  /** 'personal' in slice 1 — 'org' arrives with the org-space slice. */
  @Column({ length: 16, nullable: false, defaultSql: "'personal'" })
  scope!: string;

  /** login / secure_note / card / identity — operational metadata, never content. */
  @Column({ length: 32, nullable: false })
  entry_type!: string;

  /** base64 — the whole entry document AEAD-sealed (name INCLUDED). Opaque to the server. */
  @Column({ nullable: false })
  ciphertext!: string;

  /** base64 — the per-entry content key wrapped by the space key. Opaque to the server. */
  @Column({ nullable: false })
  cek_envelope!: string;

  /** monotonic per-entry revision — rotation/history shape. */
  @Column({ pgType: "integer", nullable: false, defaultSql: "1" })
  entry_revision!: number;
}
