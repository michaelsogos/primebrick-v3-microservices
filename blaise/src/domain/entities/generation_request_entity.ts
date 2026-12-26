/**
 * GenerationRequestEntity — blaise.generation_requests: the persistent
 * generation queue. This is what lets Blaise sleep zero-instance: the work
 * is rows in the database, never memory — the sweeper drains it on wake.
 * Status machine: queued → taken → rendering → delivering → done | failed.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("generation_requests", "blaise")
@AuditTrail()
export class GenerationRequestEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ pgType: "uuid", nullable: true })
  template_uuid?: UUID;

  @Column({ pgType: "uuid", nullable: true })
  requester_user_uuid?: UUID;

  @Column({ pgType: "jsonb", nullable: false, defaultSql: "'{}'::jsonb" })
  payload!: Record<string, unknown>;

  @Column({ length: 32, nullable: false, defaultSql: "'queued'" })
  status!: string;

  @Column({ pgType: "int4", nullable: false, defaultSql: "0" })
  attempts!: number;

  @Column({ nullable: true })
  error?: string;

  @Column({ jsType: "instant", nullable: true })
  taken_at?: Date;

  @Column({ jsType: "instant", nullable: true })
  finished_at?: Date;
}
