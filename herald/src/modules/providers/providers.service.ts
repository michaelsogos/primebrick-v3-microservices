/**
 * providers.service — `provider` domain service on `DomainService`.
 * Transport-free; consumed by the entity router.
 *
 * `provider` is `Auditable`-columns (created_by/updated_at/version stamped
 * via `actor`) but has NO `providers_audit` trail table BY REQUIREMENT —
 * entities may be audit-columned without a trail. The `auditPort` seam
 * (the documented per-entity variation point in EntityServiceConfig)
 * suppresses the default table writer so writes don't log
 * `[DAL Audit Error]` on the intentionally-absent table.
 *
 * `api_key` is a writeMode:"only" FLE column (S3 credential precedent) —
 * it never crosses ANY read boundary: the SQL projection itself excludes
 * it, so neither list nor get nor any grant can ever materialize it on a
 * wire. Rotation = rewrite, never read-back — matching the pre-existing
 * FE write-only contract. The ONLY consumer is the dispatch path, opening
 * the ciphertext service-side through an explicit projection.
 */
import { DomainService } from "@primebrick/dal-pg";
import { entityActor } from "../../db/entity-repo.js";
import { ProviderEntity } from "../../domain/entities/provider_entity.js";
import { providerMeta } from "./provider.meta.js";

export class ProvidersService extends DomainService<ProviderEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: ProviderEntity,
      actor: entityActor,
      // No `providers_audit` table by requirement — silence the default
      // trail writer (writes still stamp the Auditable columns via actor).
      auditPort: { writeAudit: async () => ({ key: 0n, changed_at: new Date(0) }) },
      list: {
        meta: providerMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}
