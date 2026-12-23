import "reflect-metadata";

import { Column, Entity, Key, Unique } from "@primebrick/dal-pg";

/**
 * `UserDirectoryRefEntity` — read-only projection of the platform identity
 * table `public.user_profiles` for delivery notification resolution
 * (arch-compliance-center-document-generation T5). The generation worker
 * knows the recipient as a user uuid; herald's send contract wants email
 * ADDRESSES — this projection is the bridge.
 *
 * Legality by platform construction: `public.user_profiles` sits in the
 * built-in PLATFORM_SHARED_TABLES exemption (dal-pg meta/schema-domain.ts),
 * the same contract `UserProfileRefEntity` enjoys for the audit display-name
 * join. This is NOT `UserProfileEntity`: the full entity — Casdoor sync,
 * all columns, CRUD + routes — stays owned by the backend. Three columns,
 * read-only, never in ENTITY_REGISTRY (the patch tooling must never manage
 * a foreign-schema table from this brick).
 */
@Entity("user_profiles", "public")
export class UserDirectoryRefEntity {
  // uuid is the table's real primary key (verified live: user_profiles_pkey
  // on uuid — there is NO id column; the dal-pg audit ref declares one but
  // the join never projects it, which is why the phantom survives there).
  @Key()
  @Unique()
  @Column({ pgType: "uuid" })
  uuid!: string;

  @Column({ length: 255, nullable: true })
  email?: string;

  @Column({ length: 255, nullable: true })
  display_name?: string;
}
