/**
 * MultipartUploadEntity — avalon.multipart_uploads: resumable multipart
 * upload sessions with expiry and completion linkage.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("multipart_uploads", "avalon")
@AuditTrail()
export class MultipartUploadEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ pgType: "uuid", nullable: false })
  namespace_uuid!: UUID;

  @Column({ nullable: false })
  key!: string;

  @Column({ pgType: "uuid", nullable: true })
  org_uuid?: UUID;

  @Column({ length: 120, nullable: false })
  upload_id!: string;

  @Column({ length: 16, nullable: false, defaultSql: "'initiated'" })
  state!: string;

  @Column({ pgType: "jsonb", nullable: false, defaultSql: "'[]'::jsonb" })
  parts!: unknown[];

  @Column({ jsType: "instant", nullable: false })
  expires_at!: Date;

  @Column({ pgType: "uuid", nullable: true })
  completed_object_uuid?: UUID;

  // R7.2: the mime the uploader declared at init — threaded into the ingest
  // funnel at complete time. NULL on machine-path sessions (the S3 surface
  // never carried it): the byte-magic sniff is the fallback authority.
  @Column({ nullable: true })
  declared_mime?: string;
}
