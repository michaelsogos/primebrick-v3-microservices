import {
  Column,
  Entity,
  Key,
  Unique,
  type UUID,
  EntityBase,
  Auditable,
  Deletable,
  FieldSecured,
} from "@primebrick/dal-pg";

@Entity("providers")
export class ProviderEntity
  extends Deletable(Auditable(EntityBase)) {
  @Key()
  @Column({ pgType: "uuid" })
  uuid: UUID;

  @Unique()
  @Column({ length: 50, nullable: false })
  provider: string;

  /** Provider API secret — FLE cold column AND writeMode:"only" (S3
   *  credential precedent): sealed per-record at write, never plaintext at
   *  rest, AND never readable through any generic read path — the column is
   *  excluded from the SQL projection itself, so no grant, admin or endpoint
   *  can ever materialize it on a wire. The ONLY consumer is the dispatch
   *  path, reading ciphertext through an explicit code-authored projection
   *  and opening it service-side (HMAC-equivalent physics: the provider API
   *  demands the plaintext secret). Rotation = rewrite, never read-back —
   *  matching the pre-existing FE write-only contract. */
  @FieldSecured()
  @Column({ nullable: true, writeMode: "only" })
  api_key?: string;

  @Column({ nullable: true })
  api_endpoint?: string;

  @Column({ nullable: true })
  from_email?: string;

  @Column({ nullable: true })
  from_name?: string;

  @Column({ nullable: true })
  reply_to?: string;







}
