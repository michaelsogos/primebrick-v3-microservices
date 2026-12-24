/**
 * API service event census — single source for `service_registry.endpoints`.
 *
 * Lifecycle wildcard emits derive from `ENTITY_REGISTRY`; semantic emits merge
 * from their owning modules' governed source maps. The registry declaration is
 * therefore derived from the same contract used at emission time, never a
 * hand-copied schema.
 */
import { entityEventPayloadSchema } from "@primebrick/sdk";
import { entityApiName, getEntityPersistenceMeta } from "@primebrick/dal-pg";
import { ENTITY_REGISTRY } from "../../domain/entities/registry.js";
import { servedEntityDecl } from "../../db/entity-name-registry.js";
import { USER_LOCKED_EVENTS_DECL } from "../auth/services/user-locked-events.js";

/**
 * `endpoints.events.emits` for the api row — the SAME declaration shape
 * `createMicroservice` auto-derives for US services from `entityDecls`.
 * The BE owns no `entityDecls` (routers are hand-composed), so the census
 * derives from `ENTITY_REGISTRY`: every governed `dal.entityService` write
 * emits `events.api.<entity>.<uuid>` on these classes regardless of HTTP
 * serving. Served entities contribute their meta; semantic `.on.` events
 * merge on top from their source-of-truth declarations.
 */
export function apiEventEmissions() {
  const emits = [];
  for (const cls of ENTITY_REGISTRY) {
    const pm = getEntityPersistenceMeta(cls);
    // Audit-trail tables are internal bookkeeping — they never emit by
    // construction; `events:false` opt-outs are equally silent.
    if (pm.isAuditTrailEntity || pm.events === false) continue;
    const entity = entityApiName(cls);
    const meta = servedEntityDecl(cls)?.meta;
    emits.push({
      subject: `events.api.${entity}.>`,
      ...(meta
        ? { label_key: `${meta.entities_ns ?? "system"}.entities.${meta.translation_key ?? entity}.singular` }
        : {}),
      payload_schema: entityEventPayloadSchema(meta),
      entity: { entity },
    });
  }
  emits.push(...(USER_LOCKED_EVENTS_DECL.emits ?? []));
  return emits;
}

/** `endpoints.entities` — duplicate-free vocabulary derived from the same census. */
export function apiEndpointEntities(emits = apiEventEmissions()): string[] {
  return [...new Set(emits.map((entry) => entry.entity?.entity).filter((entity): entity is string => typeof entity === "string"))];
}
