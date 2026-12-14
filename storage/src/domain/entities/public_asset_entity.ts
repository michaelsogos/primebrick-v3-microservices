/**
 * PublicAssetEntity — storage.public_assets: frozen published copies exposed
 * to anonymous internet — the ONLY public perimeter in the platform.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("public_assets", "storage")
@AuditTrail()
export class PublicAssetEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ pgType: "uuid", nullable: false })
  object_uuid!: UUID;

  @Column({ pgType: "uuid", nullable: false })
  object_version_uuid!: UUID;

  @Column({ nullable: false })
  asset_key!: string;

  @Column({ nullable: false })
  public_path!: string;

  @Column({ pgType: "char", length: 64, nullable: false })
  sha256!: string;

  @Column({ length: 32, nullable: false, defaultSql: "'active'" })
  status!: string;

  @Column({ pgType: "uuid", nullable: false })
  published_by!: UUID;

  @Column({ jsType: "instant", nullable: false, defaultSql: "clock_timestamp()" })
  published_at!: Date;

  @Column({ jsType: "instant", nullable: true })
  withdrawn_at?: Date;
}
