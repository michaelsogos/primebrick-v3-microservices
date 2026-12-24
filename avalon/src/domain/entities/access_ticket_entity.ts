/**
 * AccessTicketEntity — avalon.access_tickets: opaque, short-lived, bounded-use
 * capability tokens for anonymous flows. Tickets are operational traces, never
 * recipients of notifications, and carry no audit trail or soft-delete.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("access_tickets", "avalon")
export class AccessTicketEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ pgType: "char", length: 64, nullable: false })
  token_hash!: string;

  @Column({ length: 16, nullable: false })
  operation!: string;

  @Column({ pgType: "uuid", nullable: true })
  namespace_uuid?: UUID;

  @Column({ pgType: "uuid", nullable: true })
  object_uuid?: UUID;

  @Column({ pgType: "uuid", nullable: true })
  object_version_uuid?: UUID;

  @Column({ nullable: true })
  upload_key?: string;

  @Column({ pgType: "uuid", nullable: true })
  owner_user_uuid?: UUID;

  @Column({ pgType: "int4", nullable: false })
  max_uses!: number;

  @Column({ pgType: "int4", nullable: false, defaultSql: "0" })
  use_count!: number;

  @Column({ jsType: "instant", nullable: false })
  expires_at!: Date;

  @Column({ jsType: "instant", nullable: true })
  consumed_at?: Date;
}
