/**
 * ServiceRegistryRefService — read-only entity service over the platform
 * mesh census projection (service_registry_ref_entity.ts — foreign-schema,
 * PLATFORM_SHARED_TABLES exemption). The conformity surface privacy posture
 * reads the fleet self-declaration through the ordinary entity API — never
 * cross-schema peeks from the FE, never a copy.
 *
 * Write ops are not registered in the entity route decl: the projection is
 * read-only by domain truth (the registry owner is the mesh itself).
 */
import { DomainService } from "@primebrick/dal-pg";
import type { EntityMeta } from "@primebrick/sdk";
import { withColumnConstraints } from "@primebrick/dal-pg";
import { ServiceRegistryRefEntity } from "../../domain/entities/service_registry_ref_entity.js";
import { entityActor } from "../../db/entity-repo.js";

const F = (c: string) => `bedivere.entities.service_registry_ref.fields.${c}`;

export const serviceRegistryRefMeta: EntityMeta = withColumnConstraints({
  entity: "service_registry_ref",
  translation_key: "service_registry_ref",
  entities_ns: "bedivere",
  uid: "uuid",
  display_field: "code",
  columns: [
    { key: "code", label_key: F("code"), type: "text", order: 10 },
    { key: "is_enabled", label_key: F("is_enabled"), type: "boolean", order: 20 },
    { key: "endpoints", label_key: F("endpoints"), type: "text", order: 30 },
  ],
  table: { default_view: "table", default_sort: { key: "code", dir: "asc" }, default_page_size: 50, page_size_options: [25, 50, 100] },
}, ServiceRegistryRefEntity as never);

export class ServiceRegistryRefService extends DomainService<ServiceRegistryRefEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: ServiceRegistryRefEntity as never,
      actor: entityActor,
      list: {
        meta: serviceRegistryRefMeta,
        defaultSort: { key: "code", dir: "asc" },
      },
    });
  }
}
