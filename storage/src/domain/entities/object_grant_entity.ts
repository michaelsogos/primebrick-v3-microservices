/**
 * ObjectGrantEntity — storage.object_grants: explicit audited row-level
 * grants — the ONLY break-glass path (no implicit admin content bypass).
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("object_grants", "storage")
@AuditTrail()
export class ObjectGrantEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ pgType: "uuid", nullable: false })
  object_uuid!: UUID;

  @Column({ length: 16, nullable: false })
  grantee_type!: string;

  @Column({ nullable: false })
  grantee_id!: string;

  @Column({ pgType: "uuid", nullable: true })
  grantee_org_uuid?: UUID;

  @Column({ pgType: "text[]", nullable: false })
  rights!: string[];
}
