import "reflect-metadata";

import { Column, Entity, Key, Unique } from "@primebrick/dal-pg";

/**
 * `ServiceRegistryRefEntity` — read-only projection of the platform mesh
 * census `public.service_registry` for the conformity surface privacy
 * posture (arch-compliance-center-document-generation P6, ratifica D1-A
 * 2026-12-26: bedivere is the conformity home). The posture page reads what
 * the fleet DECLARES about itself at registration time
 * (`endpoints.fieldsecurity` — the secured-columns census every service
 * derives from its own entity meta) — never live table peeks, never a copy.
 *
 * Same legality contract the blaise projection enjoys (P5): the table sits
 * in the built-in PLATFORM_SHARED_TABLES exemption (dal-pg
 * meta/schema-domain.ts). Read-only, never in ENTITY_REGISTRY — the patch
 * tooling must never manage a foreign-schema table from this brick.
 */
@Entity("service_registry", "public")
export class ServiceRegistryRefEntity {
  @Key()
  @Unique()
  @Column({ pgType: "uuid" })
  uuid!: string;

  @Column({ length: 120, nullable: false })
  code!: string;

  @Column({ pgType: "jsonb", nullable: true })
  endpoints?: Record<string, unknown>;

  @Column({ pgType: "boolean", nullable: true })
  is_enabled?: boolean;
}
