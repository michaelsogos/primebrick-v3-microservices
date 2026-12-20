/**
 * ShareLinkEntity — avalon.share_links: anonymous share-by-link capability
 * rows (S-SHARE, ratifiche utente verbatim 2026-12-20 — F3 root doctrine:
 * the link is the second authorized anonymous perimeter, burn-after-first-
 * read is opt-in, expires always).
 *
 * At-rest posture: the token is a 256-bit random capability — only its
 * sha256 hash ever persists; a database leak exposes nothing usable.
 * Burn semantics (verbatim Q3=A): use_count increments only after a download
 * COMPLETES — an interrupted transfer never burns the link.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("share_links", "avalon")
@AuditTrail()
export class ShareLinkEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ pgType: "uuid", nullable: false })
  object_uuid!: UUID;

  /** sha256 hex of the capability token — never the token itself. */
  @Column({ length: 64, nullable: false })
  token_hash!: string;

  @Column({ pgType: "timestamptz", nullable: false })
  expires_at!: Date;

  /** ratifica Q3=A — burn after the first COMPLETED download. */
  @Column({ pgType: "boolean", nullable: false, defaultSql: "false" })
  burn_after_read!: boolean;

  @Column({ pgType: "int4", nullable: false, defaultSql: "0" })
  use_count!: number;

  /** Set when the burn fired — the first completed download stamp. */
  @Column({ pgType: "timestamptz", nullable: true })
  consumed_at?: Date;

  /** Owner-initiated revocation (ratifica Q5=A — semantica forte F3). */
  @Column({ pgType: "timestamptz", nullable: true })
  revoked_at?: Date;

  /** The creator — the human who minted the link (management perimeter). */
  @Column({ pgType: "uuid", nullable: false })
  creator_user_uuid!: UUID;
}
