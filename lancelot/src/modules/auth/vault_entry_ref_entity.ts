/**
 * vault-entry-ref-entity — lancelot's write projection of `vault.entries`
 * (avalon-owned domain, zero-knowledge user vault).
 *
 * WHY LANCELOT WRITES HERE (W3.5-D ratified design, iam-casdoor-retirement
 * P1): the server CAN encrypt FOR the user without ever being able to
 * decrypt — rsa_pubkey in vault.user_keys is plaintext by construction
 * ("needed by anyone wrapping FOR this user"). The enrollment finish owns
 * the recovery-codes plaintext at birth; the deposit is an insert of
 * already-wrapped opaque material. Zero-knowledge invariant preserved: no
 * plaintext content and no key material in open form ever rests here.
 *
 * The declaration is byte-exact with avalon's UserVaultEntryEntity. It is
 * deliberately NOT in lancelot's ENTITY_REGISTRY: the patch tooling scans
 * the registry and must never claim avalon-owned tables — domain ownership
 * (migrations, browse/serve/rotate UX) stays avalon's. The byte-exactness
 * guard is empirical: the deposit insert is exercised by mfa-vault-deposit
 * spec on every wave — a shape drift breaks the spec loudly.
 */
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

@Entity("entries", "vault")
@AuditTrail()
export class VaultEntryRefEntity extends Deletable(Auditable(EntityBase)) {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  /** Owner — user_profiles.uuid, the row isolation boundary. */
  @Column({ pgType: "uuid", nullable: false })
  owner_user_uuid!: UUID;

  /** 'personal' in slice 1. */
  @Column({ length: 16, nullable: false, defaultSql: "'personal'" })
  scope!: string;

  /** 'mfa_recovery' for machine deposits — operational metadata, never content. */
  @Column({ length: 32, nullable: false })
  entry_type!: string;

  /** `v1:` + base64(iv(12) ‖ ct ‖ tag(16)) — AES-256-GCM whole-document seal. */
  @Column({ nullable: false })
  ciphertext!: string;

  /** `rsa1:` + base64(RSA-OAEP-SHA256(CEK)) — machine-deposit lineage marker;
   *  `sk1:` reserved for the future browser UK wrap. */
  @Column({ nullable: false })
  cek_envelope!: string;

  /** monotonic per-entry revision — machine deposits are always born at 1. */
  @Column({ pgType: "integer", nullable: false, defaultSql: "1" })
  entry_revision!: number;
}
