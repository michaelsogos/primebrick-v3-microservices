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

/** Local Unit address — FK `customer_uuid` (REFERENCES
 *  crm.customers(uuid)); `type_uuid` is a lazy meta ref → local_address_types. */
@Entity("local_addresses")
@AuditTrail()
@Cached(300_000)
export class LocalAddressEntity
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

  @Column({ pgType: "uuid", nullable: false })
  type_uuid!: string;

  /** Street line 1 — civic number INCLUDED (international convention:
   *  providers return `housenumber` structured but we compose it into
   *  street at fill time). Street+civic is the precise locator of the
   *  person's home — secured personal_data, hot per the everything-
   *  searchable doctrine. */
  @FieldSecured({ hot: true, personal_data: true })
  @Column({ nullable: false })
  street!: string;

  /** Street line 2 — the two-line address cases (UK-style flat/unit,
   *  "c/o", internal notes). Same trust class as street. */
  @FieldSecured({ hot: true, personal_data: true })
  @Column({ nullable: true })
  street2?: string;

  /** Postal code — in rural areas ZIP+town nearly identifies. */
  @FieldSecured({ hot: true, personal_data: true })
  @Column({ length: 20, nullable: false })
  postal_code!: string;

  /** City — hot because territory segmentation is a core CRM function
   *  AND erasure completeness is preserved either way. */
  @FieldSecured({ hot: true, personal_data: true })
  @Column({ nullable: false })
  city!: string;

  @FieldSecured({ hot: true, personal_data: true })
  @Column({ nullable: true })
  province?: string;

  /** ISO 3166-1 alpha-2 — same doctrine as city. */
  @FieldSecured({ hot: true, personal_data: true })
  @Column({ length: 2, nullable: false })
  country!: string;

  /** Precise coordinates = exact home position — identifying as much
   *  as street. Typed secured scalars: JSON serialization write-side,
   *  type-driven deserialization read-side (exact float8 round-trip). */
  @FieldSecured({ hot: true, personal_data: true })
  @Column({ pgType: "float8", nullable: true })
  lat?: number;

  @FieldSecured({ hot: true, personal_data: true })
  @Column({ pgType: "float8", nullable: true })
  lng?: number;

  /** POI display name when the address is a point of interest. */
  @Column({ nullable: true })
  poi_name?: string;
}
