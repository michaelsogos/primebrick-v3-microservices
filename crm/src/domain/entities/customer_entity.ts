/**
 * CustomerEntity — CRM-owned `customer` domain entity.
 *
 * Every declared property is a column with the same SQL name (e.g.
 * `display_name` → `display_name`). `@Column` is only for overrides
 * (`pgType`, `sqlName`, `nullable`).
 *
 * The `!` suffix is required by TypeScript (`strictPropertyInitialization`):
 * values are assigned by the hydration / DAL layer, not at class declaration.
 *
 * Schema = module boundary: the entity lives in the `crm` schema and is
 * registered in `ENTITY_REGISTRY` — `assertEntitySchemaDomain` and the drift
 * check enforce it at boot.
 */

import type { UUID, IExposableEntity, IClonableEntity } from "@primebrick/dal-pg";
import {
  Column,
  Entity,
  Key,
  Unique,
  SequenceField,
  IanaOf,
  ReasonOf,
  AuditTrail,
  EntityBase,
  Auditable,
  Clonable,
  Deletable,
  FieldSecured,
} from "@primebrick/dal-pg";
import { Cached } from "@primebrick/sdk";

export type CustomerStatus = "ACTIVE" | "INACTIVE";

@Entity("customers")
@AuditTrail()
@Cached(300_000) // 5 min TTL — mutable business data
export class CustomerEntity
  extends Clonable(Deletable(Auditable(EntityBase)))
  implements IExposableEntity, IClonableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid: UUID;

  /** Human customer code — absolutely unique (a deleted row's code is
   *  never reusable; restore must never collide). Seq-bound: the write
   *  payload carries a sequence directive resolved in-transaction;
   *  the default sequence materializes lazily on first write under its
   *  deterministic bound uuid (`sequenceBoundUuid("customers.code")`). */
  @Unique()
  @SequenceField({ pattern: "CUST-{seq:5}", step: 1n, start: 1n })
  @Column({ length: 20, nullable: false })
  code: string;

  /** Informal display name — may be a pseudonym, not verified. The fiscal
   *  registered name lives on `customer_accounts.company_name`; contact
   *  channels live on `customer_contacts`; LU addresses on
   *  `local_addresses`. */
  @Column({ nullable: true })
  display_name?: string;

  /** Lazy meta ref → customer_types (private, company, pa, charity, …). */
  @Column({ pgType: "uuid", nullable: true })
  customer_type_uuid?: string;

  /** Lazy meta ref → qualifications (LEAD→… lifecycle). */
  @Column({ pgType: "uuid", nullable: true })
  qualification_uuid?: string;

  /** Lazy meta ref → marketing_qualifications (MQL/SAL/SQL/PQL). */
  @Column({ pgType: "uuid", nullable: true })
  marketing_qualification_uuid?: string;

  /** Lazy meta ref → company_dimensions; n/a when type=private. */
  @Column({ pgType: "uuid", nullable: true })
  company_dimension_uuid?: string;

  /** Union alias — NOT NULL esplicito per DDL */
  @Column({ nullable: false })
  status: CustomerStatus;

  /**
   * Customer onboarding instant, stored as `timestamptz` (UTC in PostgreSQL).
   * Pair with {@link onboarding_time_zone} so the UI can format in the creator IANA zone (incl. DST).
   */
  @Column({ nullable: true, jsType: "instant", writeMode: "once" })
  onboarding_at?: Date;

  /** IANA time zone id (e.g. `Europe/Rome`) captured when onboarding was recorded. */
  @IanaOf("onboarding_at")
  @Column({ length: 100, nullable: true, writeMode: "once" })
  onboarding_time_zone?: string;

  /** Preferred communication locale — BCP-47 tag (e.g. `it-IT`, `en-US`).
   *  User-configured; rides the CRM event customer snapshot so rule
   *  payload maps can resolve `languageIso` for localizable callables. */
  @Column({ length: 35, nullable: true })
  preferred_locale?: string;

  /** WHY the customer was soft-deleted — the vocabulary row's `label_key`
   *  verbatim, captured through the merged delete dialog (never a form
   *  widget). The `@ReasonOf` binding derives the write-once badge column,
   *  the graph/vocabulary companion dict entities and the delete
   *  interception — self-contained history, independent of the vocabulary
   *  row lifecycle. */
  @ReasonOf("deleted_at")
  @Column({ length: 200, nullable: true })
  deleted_at_reason?: string;

  /** Primary email — born-secured column (FLE first adoption, canon
   *  `crm-customer-model-local-address.md:294-300`): the value NEVER lives
   *  in the base table; it is sealed per-record into `customers_pii` with
   *  the row-uuid key. Hot: mirrored into the RAM query index when M5.1
   *  lands — fragment search on email is a product requirement.
   *  personal_data: the email of a private person IS the person — drags
   *  the row into the erasure chain. */
  @FieldSecured({ hot: true, personal_data: true })
  @Column({ length: 320, nullable: true })
  email?: string;

  /** Tax code / VAT identifier — born-secured like `email` (same canon);
   *  ciphertext-only persistence, hot for VAT fragment search. For a
   *  private person the tax code is the most identifying datum of all —
   *  personal_data, erasure-chain bound. `@Unique()` composes piece 12.3:
   *  a fiscal identifier is unique by law — enforced app-side in-lock,
   *  never by physical index (impossible on ciphertext). */
  @Unique()
  @FieldSecured({ hot: true, personal_data: true })
  @Column({ length: 64, nullable: true })
  tax_code?: string;

}
