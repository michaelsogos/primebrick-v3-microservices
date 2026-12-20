import {
  Entity,
  Key,
  Column,
  type UUID,
  EntityBase,
  Auditable,
  Deletable,
} from "@primebrick/dal-pg";

/**
 * passkey_envelopes — per-credential UK envelopes (zero-knowledge user vault).
 *
 * Each passkey produces a DIFFERENT PRF secret, so every enrolled passkey
 * wraps the same user key (UK) in its own envelope — max 5 per user
 * (industry bound, ratified design). A user with three passkeys has three
 * rows here; any of them unlocks the same vault. Device-bound passkeys die
 * with the device — the row becomes useless but harmless (password and
 * recovery remain), and pruning is a user gesture.
 *
 * Everything on this row is opaque to the server: the envelope is the UK
 * wrapped by the HKDF-expanded PRF secret — the secret itself never
 * transits.
 */
@Entity("passkey_envelopes", "vault")
export class PasskeyEnvelopeEntity extends Deletable(Auditable(EntityBase)) {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ pgType: "uuid", nullable: false })
  user_uuid!: UUID;

  /** The platform passkey credential this envelope belongs to (user_passkeys.credential_id). */
  @Column({ nullable: false })
  credential_id!: string;

  /** base64 — UK wrapped by the HKDF-expanded PRF secret of THIS credential. Opaque. */
  @Column({ nullable: false })
  envelope!: string;

  /** User-facing label scaffold ("Windows Hello", "iPhone di Mario") — cosmetic, never secret. */
  @Column({ length: 120, nullable: true })
  label?: string;
}
