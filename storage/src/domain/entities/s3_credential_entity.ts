/**
 * S3CredentialEntity — storage.s3_credentials: pure M2M credentials with
 * anti-escalation namespace binding and lifecycle active/suspended/revoked
 * (P5-ratified governance). Secrets are ciphertext — never plaintext.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, ReasonOf, EntityBase, Auditable, Deletable, FieldSecured } from "@primebrick/dal-pg";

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

  /** SigV4 secret — born-secured FLE column (CRM precedent) AND
   *  writeMode:"only" (arch ratified): sealed at write, never plaintext at
   *  rest, AND never readable through any generic read path — the column is
   *  excluded from the SQL projection itself, so no grant, admin or endpoint
   *  can ever materialize it on a wire. The ONLY consumer is the SigV4
   *  verifier, reading ciphertext through an explicit code-authored
   *  projection and opening it service-side (vertical composition — the
   *  OWASP automated-delivery seam). Rotation = rewrite, never read-back. */
  @FieldSecured({ tier: "encrypted" })
  @Column({ nullable: true, writeMode: "only" })
  secret_key_ciphertext?: string;

  /** M2M capability set — the api_keys family precedent: permissions attached
   *  to the credential row itself as jsonb (ratified family model, plan :656).
   *  Closed storage.* vocabulary enforced at issuance; never step-up-only. */
  @Column({ pgType: "jsonb", nullable: false, defaultSql: "'[]'::jsonb" })
  permissions!: string[];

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
