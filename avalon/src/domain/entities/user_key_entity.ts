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

/**
 * user_keys — ONE row per activated vault user (zero-knowledge user vault,
 * feature-user-vault-zeroknowledge slice 1).
 *
 * ZERO-KNOWLEDGE INVARIANT — every secret on this row is an opaque envelope
 * the server can never open: the user key (UK) never exists here in any
 * form, wrapped only inside `password_envelope` (Argon2id-derived wrapping)
 * and the per-credential passkey envelopes (passkey_envelopes table).
 * There is NO password verifier BY CONSTRUCTION: the server never checks
 * the master password — the AEAD unwrap failure in the browser is the
 * only test, so this table carries nothing that could oracle a guess.
 *
 * Plaintext by design (not secrets): the argon2 salt (a salt is not a
 * secret — it exists to make derivations unique, ratified design: random
 * per-user, NEVER the email because org-managed emails change), the KDF
 * parameters (versioned per row for future migration), and the RSA public
 * key (public by construction — anyone wrapping key material FOR this
 * user needs it).
 */
@Entity("user_keys", "vault")
@AuditTrail()
export class UserKeyEntity extends Deletable(Auditable(EntityBase)) {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  /** The platform user this vault belongs to — ownership is the row isolation. */
  @Unique()
  @Column({ pgType: "uuid", nullable: false })
  user_uuid!: UUID;

  /** Denormalized username — operational/forensic convenience only, never a secret. */
  @Column({ length: 255, nullable: false })
  owner_username!: string;

  /** base64 — random per-user, immutable (never the email: emails change in org-managed identity). */
  @Column({ nullable: false })
  argon2_salt!: string;

  /** JSON — versioned KDF parameters (memory/iterations/parallelism) per row: migration-capable. */
  @Column({ nullable: false })
  argon2_params!: string;

  /** base64 — UK wrapped by the Argon2id-derived master key. Opaque to the server. */
  @Column({ nullable: false })
  password_envelope!: string;

  /** PEM/base64 public key — plaintext by construction, needed by anyone wrapping FOR this user. */
  @Column({ nullable: false })
  rsa_pubkey!: string;

  /** base64 — RSA private key wrapped by the UK. Opaque to the server. */
  @Column({ nullable: false })
  rsa_privkey_envelope!: string;

  /** monotonic key version — rotation-ready shape. */
  @Column({ pgType: "integer", nullable: false, defaultSql: "1" })
  key_version!: number;

  @Column({ length: 32, nullable: false, defaultSql: "'active'" })
  status!: string;
}
