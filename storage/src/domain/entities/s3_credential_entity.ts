/**
 * S3CredentialEntity — storage.s3_credentials: pure M2M credentials with
 * anti-escalation namespace binding and lifecycle active/suspended/revoked
 * (P5-ratified governance). Secrets are ciphertext — never plaintext.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, ReasonOf, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("s3_credentials", "storage")
@AuditTrail()
export class S3CredentialEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ length: 255, nullable: false })
  label!: string;

  @Column({ pgType: "uuid", nullable: true })
  org_uuid?: UUID;

  @Column({ pgType: "uuid", nullable: true })
  namespace_uuid?: UUID;

  @Column({ length: 80, nullable: false })
  access_key_id!: string;

  @Column({ nullable: false })
  secret_key_ciphertext!: string;

  @Column({ length: 32, nullable: false, defaultSql: "'active'" })
  status!: string;

  @ReasonOf("status")
  @Column({ length: 200, nullable: true })
  status_reason?: string;

  @Column({ jsType: "instant", nullable: true })
  expires_at?: Date;

  @Column({ jsType: "instant", nullable: true })
  last_used_at?: Date;

  @ReasonOf("deleted_at")
  @Column({ length: 200, nullable: true })
  deleted_at_reason?: string;
}
