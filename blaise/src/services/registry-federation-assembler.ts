/**
 * registry-federation-assembler — the brick-internal assembler that builds
 * the Art. 30 inventory input for compliance document templates
 * (arch-compliance-center-document-generation P5).
 *
 * Ratified flow (R.4): the truth is what the fleet DECLARES about itself —
 * every service registers `endpoints.fieldsecurity` at boot (the secured-
 * columns census the sdk derives from its own entity meta). This assembler
 * reads that declaration from the platform mesh census (service_registry,
 * read-only projection — PLATFORM_SHARED_TABLES exemption by construction)
 * and shapes it into the deterministic input the template renders.
 *
 * What it NEVER does: peek at live tables, invent purposes, fabricate
 * controller facts. Missing controller configuration surfaces as explicit
 * nulls — the template renders the honest empty state for a compliance
 * artifact the operator must complete, never a plausible-looking lie.
 *
 * Determinism is a compliance requirement: services and entities are
 * sorted so two renders of the same fleet state produce the same document.
 */
import { DomainService, Filter, field } from "@primebrick/dal-pg";
import { ServiceRegistryRefEntity } from "../domain/entities/service_registry_ref_entity.js";
import { GenerationRequestEntity } from "../domain/entities/registry.js";
import { entityActor } from "../db/entity-repo.js";
import type { BlaiseConfigService } from "./blaise-config.js";

export interface FederatedEntityInventory {
  entity: string;
  columns: string[];
}
export interface FederatedServiceInventory {
  service: string;
  entities: FederatedEntityInventory[];
}
export interface RegistryFederationInput {
  inventory: FederatedServiceInventory[];
  controller: {
    contact: string | null;
    dpo: string | null;
  };
  censused_services: number;
}

export class RegistryFederationAssembler extends DomainService<GenerationRequestEntity & Record<string, unknown>> {
  constructor(private readonly config: BlaiseConfigService) {
    super({
      // DomainService wants a home entity for the svc harness — the
      // assembler owns no table of its own; the request entity is the
      // brick-internal anchor the other brick services already use.
      entity: GenerationRequestEntity,
      actor: entityActor,
      list: { searchableKeys: [], filterableKeys: new Set() },
    });
  }

  /** Assemble the federation input: the fleet-wide secured-columns census
   *  plus the controller facts declared in configuration. */
  async assemble(): Promise<RegistryFederationInput> {
    const rows = (await this.svcFor(ServiceRegistryRefEntity as never).query<ServiceRegistryRefEntity>(null, {
      filters: [Filter.fieldValue(field(ServiceRegistryRefEntity, "is_enabled"), "=", true)],
    })) as unknown as Array<{ code: string; endpoints?: Record<string, unknown> }>;

    // The registry censuses service REGISTRATIONS, not logical services:
    // the dev fabric accumulates duplicate rows per code (online + stale
    // offline restarts — measured: crm x2, herald x12). The inventory is a
    // per-service census, so declarations merge by union: same entity
    // declared by several registrations contributes the union of its
    // secured columns — for an Art. 30 completeness document, over-
    // approximating the census is the conservative-correct semantics,
    // never a fabrication (every column listed IS declared by the fleet).
    const merged = new Map<string, Map<string, Set<string>>>();
    let censused = 0;
    for (const row of rows) {
      censused++;
      const declared = (row.endpoints as { fieldsecurity?: { entities?: Array<{ entity?: unknown; secured_columns?: unknown }> } } | undefined)
        ?.fieldsecurity?.entities;
      if (!Array.isArray(declared)) continue;
      for (const e of declared) {
        if (typeof e?.entity !== "string" || !Array.isArray(e?.secured_columns) || e.secured_columns.length === 0) continue;
        let entities = merged.get(row.code);
        if (!entities) {
          entities = new Map();
          merged.set(row.code, entities);
        }
        let columns = entities.get(e.entity);
        if (!columns) {
          columns = new Set();
          entities.set(e.entity, columns);
        }
        for (const c of e.secured_columns) if (typeof c === "string") columns.add(c);
      }
    }
    const inventory: FederatedServiceInventory[] = [...merged.entries()]
      .map(([service, entities]) => ({
        service,
        entities: [...entities.entries()]
          .map(([entity, columns]) => ({ entity, columns: [...columns].sort() }))
          .sort((a, b) => a.entity.localeCompare(b.entity)),
      }))
      .sort((a, b) => a.service.localeCompare(b.service));

    const [contact, dpo] = await Promise.all([
      this.config.configValue("compliance.controller_contact"),
      this.config.configValue("compliance.dpo_contact"),
    ]);

    // Config honesty: an empty-string contact is an undeclared fact, not a
    // fact — normalize to null so the template renders the explicit
    // "non dichiarato" state a compliance artifact must carry.
    const declared = (v: string | null): string | null => (v && v.trim().length > 0 ? v : null);
    return {
      inventory,
      controller: { contact: declared(contact), dpo: declared(dpo) },
      censused_services: censused,
    };
  }
}
