import type { UUID, IClonableEntity } from "@primebrick/dal-pg";
import {
  Column,
  Entity,
  FieldSecured,
  Key,
  AuditTrail,
  EntityBase,
  Auditable,
  Clonable,
  Deletable,
  OwnershipEdge,
} from "@primebrick/dal-pg";
import { Cached } from "@primebrick/sdk";

/** Customer contact channel — sub-array of the customer (SMS/VOICE/EMAIL/…).
 *  `value` semantics come from the type's `value_kind`; one default per
 *  (customer,type) — partial unique index in DDL. */
@Entity("customer_contacts")
@AuditTrail()
@Cached(300_000)
export class CustomerContactEntity
  extends Clonable(Deletable(Auditable(EntityBase)))
  implements IClonableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  /** FK → customers.uuid — the owning customer; the ownership edge
   *  drags the row into the customer's erasure chain (piece 3.4). */
  @OwnershipEdge("customer")
  @Column({ pgType: "uuid", nullable: false })
  customer_uuid!: string;

  /** Lazy meta ref → contact_types. */
  @Column({ pgType: "uuid", nullable: false })
  type_uuid!: string;

  /** The contact value — phone number / email of the person. Secured
   *  hot: fragment search by number is a daily operator flow; personal_data
   *  — the cleanest case in the model. */
  @FieldSecured({ hot: true, personal_data: true })
  @Column({ nullable: false })
  value!: string;

  @Column({ pgType: "boolean", nullable: false, defaultSql: "false" })
  is_default!: boolean;

  /** Free-text label ("cellulare mamma") — same trust class as the
   *  value it describes; near-zero cost on a row already in perimeter. */
  @FieldSecured({ hot: true, personal_data: true })
  @Column({ nullable: true })
  label?: string;
}
