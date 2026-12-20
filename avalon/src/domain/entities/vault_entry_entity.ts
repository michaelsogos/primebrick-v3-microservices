import {
  Entity,
  Key,
  Unique,
  UniqueIndex,
  Column,
  AuditTrail,
  type UUID,
  EntityBase,
  Auditable,
  Deletable,
} from "@primebrick/dal-pg";

/**
 * vault_entries — the VaultStorage physical rows (arch-vault-kms M10-slice).
 * One row PER REVISION of a secret: the ciphertext envelope (`enc:v1:…`)
 * lives inline in the row — never the plaintext, which is sealed BEFORE
 * the write path touches the DAL. The DEK per secret is wrapped in
 * `avalon.crypto_keys` under subject `vault-<scope>-<key>` (dash-form:
 * the envelope grammar embeds the subject and forbids colons).
 *
 * Rotation IS a new row at revision+1 — no update-in-place ever happens
 * semantically; `current` is max(revision) per (scope, key), readers never
 * apply window policy. The composite unique is the race guard for
 * concurrent writers (boot self-heal migrations are race-proof by it).
 *
 * Audit rides the governed machinery: audit rows copy the CIPHERTEXT —
 * safe by construction, the fabric "plaintext in audit" objection does
 * not apply because the plaintext never exists at rest here.
 *
 * NOT `_pii`: operational secret material, not personal data.
 * Column note: the rotation counter is `revision` — never `version`,
 * which every governed entity already owns for optimistic locking.
 */
@Entity("vault_entries")
@AuditTrail()
@UniqueIndex({ name: "vault_entries_scope_key_revision_uq" })
export class VaultEntryEntity
  extends Deletable(Auditable(EntityBase)) {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Unique("vault_entries_scope_key_revision_uq", 0)
  @Column({ length: 100, nullable: false })
  scope!: string;

  @Unique("vault_entries_scope_key_revision_uq", 1)
  @Column({ length: 200, nullable: false })
  key!: string;

  @Unique("vault_entries_scope_key_revision_uq", 2)
  @Column({ pgType: "integer", nullable: false })
  revision!: number;

  /** The sealed envelope — `enc:v1:<subject>:<payload>` ciphertext.
   *  Never a plaintext, never a pointer: the value itself, sealed.
   *  `writeMode: "only"` (arch-vault-kms V3, entity-meta ratified semantic):
   *  excluded from the SQL projection itself on every generic read path —
   *  PG never returns it on list/get/write-echoes; audit deltas carry only
   *  the fact-of-change (values never, not even ciphertext). The boot
   *  custody read path is explicit code-authored SQL inside the sdk — the
   *  only sanctioned escape, exactly as the semantic prescribes. */
  @Column({ nullable: false, writeMode: "only" })
  ciphertext!: string;

  /** The dict-shape browse flag (arch-object-storage S-VAULT): exactly one
   *  row per (scope, key) carries current=true — the max revision — and the
   *  partial unique index `vault_entries_one_current_per_key` makes the
   *  invariant physical. The write surface maintains it inside the rotation
   *  transaction: siblings are switched off BEFORE the new revision insert,
   *  never the reverse order (the index would reject the transient overlap).
   *  History rows keep current=false forever — immutable audit, never noise. */
  @Column({ pgType: "boolean", nullable: false, defaultSql: "false" })
  current!: boolean;
}
