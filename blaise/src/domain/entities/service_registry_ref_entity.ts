import "reflect-metadata";

import { Column, Entity, Key, Unique } from "@primebrick/dal-pg";

/**
 * `ServiceRegistryRefEntity` — read-only projection of the platform mesh
 * census `public.service_registry` for the compliance document federation
 * (arch-compliance-center-document-generation P5). The Art. 30 inventory is
 * assembled from what the fleet DECLARES about itself at registration time
 * (`endpoints.fieldsecurity` — the secured-columns census every service
 * derives from its own entity meta) — never from live table peeks, never
 * from caller-supplied input.
 *
 * Legality by platform construction: `public.service_registry` sits in the
 * built-in PLATFORM_SHARED_TABLES exemption (dal-pg meta/schema-domain.ts),
 * the same contract `UserDirectoryRefEntity` enjoys for delivery recipient
 * resolution. Five columns, read-only, never in ENTITY_REGISTRY (the patch
 * tooling must never manage a foreign-schema table from this brick).
 */
@Entity("service_registry", "public")
export class ServiceRegistryRefEntity {
  @Key()
  @Unique()
  @Column({ pgType: "uuid" })
  uuid!: string;

  @Column({ length: 120, nullable: false })
  code!: string;

  @Column({ length: 500, nullable: true })
  base_url?: string;

  @Column({ pgType: "jsonb", nullable: true })
  endpoints?: Record<string, unknown>;

  @Column({ pgType: "boolean", nullable: true })
  is_enabled?: boolean;

  @Column({ length: 40, nullable: true })
  status?: string;

  @Column({ length: 120, nullable: true })
  instance_id?: string;
}
