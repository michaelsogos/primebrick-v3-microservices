/**
 * vault-user-key-ref-entity — lancelot's read projection of `vault.user_keys`
 * (avalon-owned). The deposit path reads ONLY rsa_pubkey + status: the public
 * half is plaintext by construction ("needed by anyone wrapping FOR this
 * user" — avalon user_key_entity.ts). The opaque envelopes (password_envelope,
 * rsa_privkey_envelope) are declared for drift-check byte-exactness and are
 * never read by any lancelot code path.
 */
import {
  Entity,
  Key,
  Unique,
  Column,
  type UUID,
  EntityBase,
  Auditable,
  Deletable,
  AuditTrail,
} from "@primebrick/dal-pg";

@Entity("user_keys", "vault")
@AuditTrail()
export class VaultUserKeyRefEntity extends Deletable(Auditable(EntityBase)) {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  /** The platform user this vault belongs to — user_profiles.uuid. */
  @Unique()
  @Column({ pgType: "uuid", nullable: false })
  user_uuid!: UUID;

  @Column({ length: 255, nullable: false })
  owner_username!: string;

  @Column({ nullable: false })
  argon2_salt!: string;

  @Column({ nullable: false })
  argon2_params!: string;

  @Column({ nullable: false })
  password_envelope!: string;

  /** base64 SPKI-DER RSA-4096 — plaintext by design, the deposit wraps FOR this. */
  @Column({ nullable: false })
  rsa_pubkey!: string;

  @Column({ nullable: false })
  rsa_privkey_envelope!: string;

  @Column({ pgType: "integer", nullable: false, defaultSql: "1" })
  key_version!: number;

  @Column({ length: 32, nullable: false, defaultSql: "'active'" })
  status!: string;
}
