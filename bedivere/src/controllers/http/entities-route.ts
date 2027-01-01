/**
 * entities-route — canonical entity CRUD for the service's schema
 * entities, behind the SDK `makeEntityRouter` factory (auth → RBAC →
 * validation → ONE service call → RFC 7807). The BE `/svc/<code>` proxy
 * makes it a pure transport hop.
 *
 *   /api/v1/entities/security_anomaly/meta|list|:uuid
 *
 * RBAC: exact per-op permissions from the closed SDK registry
 * (bedivere.security_anomaly.* canonical 14-set) — never sentinels:
 * anomaly reads are security-console traffic behind governed roles.
 * anomaly_type/severity are closed vocabularies enforced HERE at the
 * write boundary (zod-free structural check against the entity's own
 * ANOMALY_TYPES/ANOMALY_SEVERITIES — the entity file is the single
 * source of truth, the route never restates a copy).
 *
 * The `{entity, translations}` write envelope becomes `{entity}`-only:
 * translation writes are gateway-owned and never accepted by a US route.
 */
import {
  Permission,
  ValidationError,
  type EntityRouteDecl,
  type EntityServiceLike,
} from "@primebrick/sdk";

import { SecurityAnomaliesService } from "../../modules/security/security-anomalies.service.js";
import { securityAnomalyMeta } from "../../modules/security/security-anomaly.meta.js";
import { ANOMALY_TYPES, ANOMALY_SEVERITIES } from "../../domain/entities/security_anomaly_entity.js";
import { ComplianceArtifactsService } from "../../modules/compliance/compliance-artifacts.service.js";
import { complianceArtifactMeta } from "../../modules/compliance/compliance-artifact.meta.js";
import { ServiceRegistryRefService, serviceRegistryRefMeta } from "../../modules/compliance/service-registry-ref.service.js";
import { RateLimitMeasurementsService } from "../../modules/security/rate-limit-measurements.service.js";
import { rateLimitMeasurementMeta } from "../../modules/security/rate-limit-measurement.meta.js";
import { RateLimitRecommendationsService } from "../../modules/security/rate-limit-recommendations.service.js";
import { rateLimitRecommendationMeta } from "../../modules/security/rate-limit-recommendation.meta.js";
import { SecurityIncidentsService } from "../../modules/security/security-incidents.service.js";
import { ConformityEventsService } from "../../modules/security/conformity-events.service.js";
import { conformityEventMeta } from "../../modules/security/conformity-event.meta.js";
import { securityIncidentMeta } from "../../modules/security/security-incident.meta.js";

const P = {
  meta: [Permission.BEDIVERE_SECURITY_ANOMALY_READ_ALL],
  list: [Permission.BEDIVERE_SECURITY_ANOMALY_READ_ALL],
  get: [Permission.BEDIVERE_SECURITY_ANOMALY_READ_SINGLE],
  create: [Permission.BEDIVERE_SECURITY_ANOMALY_CREATE_SINGLE],
  update: [Permission.BEDIVERE_SECURITY_ANOMALY_UPDATE_SINGLE],
  delete: [Permission.BEDIVERE_SECURITY_ANOMALY_DELETE_SINGLE],
  restore: [Permission.BEDIVERE_SECURITY_ANOMALY_RESTORE_SINGLE],
  audit: [Permission.BEDIVERE_SECURITY_ANOMALY_READ_AUDIT],
  export: [Permission.BEDIVERE_SECURITY_ANOMALY_EXPORT],
  bulkDelete: [Permission.BEDIVERE_SECURITY_ANOMALY_DELETE_BULK],
  bulkRestore: [Permission.BEDIVERE_SECURITY_ANOMALY_RESTORE_BULK],
  bulkUpdate: [Permission.BEDIVERE_SECURITY_ANOMALY_UPDATE_BULK],
};

/** `{entity}` write envelope — strict, no `translations` sibling — plus
 *  closed-vocabulary enforcement on anomaly_type/severity for writes that
 *  carry them. */
function entityBody(raw: unknown): { entity: Record<string, unknown> } {
  const body = raw as Record<string, unknown>;
  if (
    body?.translations !== undefined ||
    !body?.entity ||
    typeof body.entity !== "object" ||
    Array.isArray(body.entity)
  ) {
    throw new ValidationError("Request body must be { entity: {...} }");
  }
  const entity = body.entity as Record<string, unknown>;
  if (entity.anomaly_type !== undefined && !(ANOMALY_TYPES as readonly string[]).includes(entity.anomaly_type as string)) {
    throw new ValidationError(`anomaly_type must be one of ${ANOMALY_TYPES.join("|")}`);
  }
  if (entity.severity !== undefined && !(ANOMALY_SEVERITIES as readonly string[]).includes(entity.severity as string)) {
    throw new ValidationError(`severity must be one of ${ANOMALY_SEVERITIES.join("|")}`);
  }
  return { entity };
}

/** Entity declarations — makeServiceRoutes derives BOTH the CRUD routers
 *  and their OpenAPI path blocks from this single config set. */
export const bedivereEntityDecls: EntityRouteDecl[] = [
  {
    entityName: "security_anomaly",
    spec: { tag: "security_anomalies", label: "security anomaly" },
    service: new SecurityAnomaliesService() as unknown as EntityServiceLike,
    meta: securityAnomalyMeta,
    schemas: { createBody: entityBody, updateBody: entityBody },
    permissions: {
      meta: P.meta, list: P.list, get: P.get,
      create: P.create, update: P.update, export: P.export,
      delete: P.delete, restore: P.restore, audit: P.audit,
      bulkDelete: P.bulkDelete, bulkRestore: P.bulkRestore, bulkUpdate: P.bulkUpdate,
    },
  },
  {
    // The GDPR breach-workflow object — READ-ONLY entity surface BY
    // CONSTRUCTION: writes are actions-only (security_incident_open /
    // security_incident_transition), because the legal invariants — the
    // 72h deadline arithmetic, the guarded lifecycle — are machine
    // business logic a raw CRUD write would bypass.
    entityName: "security_incident",
    spec: { tag: "security_incidents", label: "security incident" },
    service: new SecurityIncidentsService() as unknown as EntityServiceLike,
    meta: securityIncidentMeta,
    permissions: {
      meta: [Permission.BEDIVERE_SECURITY_INCIDENT_READ_ALL],
      list: [Permission.BEDIVERE_SECURITY_INCIDENT_READ_ALL],
      get: [Permission.BEDIVERE_SECURITY_INCIDENT_READ_SINGLE],
      audit: [Permission.BEDIVERE_SECURITY_INCIDENT_READ_AUDIT],
    },
  },
  {
    // The register of human work — READ-ONLY entity surface BY
    // CONSTRUCTION: writes are actions-only (conformity_event_take_charge /
    // mark_not_applicable / mark_resolved / reopen), because birth-at-first-
    // decision and the guarded lifecycle are machine business logic a raw
    // CRUD write would bypass (security_incident precedent, same doctrine).
    entityName: "conformity_event",
    spec: { tag: "conformity_events", label: "conformity event" },
    service: new ConformityEventsService() as unknown as EntityServiceLike,
    meta: conformityEventMeta,
    permissions: {
      meta: [Permission.BEDIVERE_CONFORMITY_EVENT_READ_ALL],
      list: [Permission.BEDIVERE_CONFORMITY_EVENT_READ_ALL],
      get: [Permission.BEDIVERE_CONFORMITY_EVENT_READ_SINGLE],
      audit: [Permission.BEDIVERE_CONFORMITY_EVENT_READ_AUDIT],
    },
  },
  {
    // The compliance archive custody — READ-ONLY BY CONSTRUCTION: only the
    // read ops carry permissions, so write routes are never registered
    // (entity-router.ts:223 "presence registers the route"). Custody rows
    // are machine-written through the bedivere.custody.deposit intake —
    // no human write path exists, therefore no write grant exists.
    entityName: "compliance_artifact",
    spec: { tag: "compliance_artifacts", label: "compliance artifact" },
    service: new ComplianceArtifactsService() as unknown as EntityServiceLike,
    meta: complianceArtifactMeta,
    permissions: {
      meta: [Permission.BEDIVERE_COMPLIANCE_ARTIFACT_READ_ALL],
      list: [Permission.BEDIVERE_COMPLIANCE_ARTIFACT_READ_ALL],
      get: [Permission.BEDIVERE_COMPLIANCE_ARTIFACT_READ_SINGLE],
      audit: [Permission.BEDIVERE_COMPLIANCE_ARTIFACT_READ_AUDIT],
    },
  },
  {
    // The fleet census projection feeding the conformity privacy posture —
    // read-only by domain truth: public.service_registry is owned by the
    // mesh itself, writes are unrepresentable here.
    // nav:false opt-out — machine census projection, never a leaf: the
    // conformity page composes it through the entity API, no standalone
    // UI surface exists for it (and its foreign table name would derive
    // a singular leaf, correctly rejected at enrollment).
    nav: false,
    entityName: "service_registry_ref",
    spec: { tag: "service_registry_refs", label: "service registry ref" },
    service: new ServiceRegistryRefService() as unknown as EntityServiceLike,
    meta: serviceRegistryRefMeta,
    permissions: {
      meta: [Permission.BEDIVERE_SERVICE_REGISTRY_REF_READ_ALL],
      list: [Permission.BEDIVERE_SERVICE_REGISTRY_REF_READ_ALL],
      get: [Permission.BEDIVERE_SERVICE_REGISTRY_REF_READ_SINGLE],
    },
  },
  {
    // The continuous rate-limit measurement series — READ-ONLY BY CONSTRUCTION
    // (compliance_artifact precedent): rows are machine-written by the
    // bedivere.rate_limit_measurement system job — no human write path exists,
    // therefore no write grant exists. This IS the paginetta of the frame
    // canonico: the measurement evidence composed through the standard entity
    // console, zero custom UI machinery.
    entityName: "rate_limit_measurement",
    spec: { tag: "rate_limit_measurements", label: "rate limit measurement" },
    service: new RateLimitMeasurementsService() as unknown as EntityServiceLike,
    meta: rateLimitMeasurementMeta,
    permissions: {
      meta: [Permission.BEDIVERE_RATE_LIMIT_MEASUREMENT_READ_ALL],
      list: [Permission.BEDIVERE_RATE_LIMIT_MEASUREMENT_READ_ALL],
      get: [Permission.BEDIVERE_RATE_LIMIT_MEASUREMENT_READ_SINGLE],
      audit: [Permission.BEDIVERE_RATE_LIMIT_MEASUREMENT_READ_AUDIT],
    },
  },
  {
    // The recommendation insight rows — same read-only shape. The automatic
    // entity event on create is the herald mail-path trigger (quarantine
    // precedent); the console page is the human drill-down surface.
    entityName: "rate_limit_recommendation",
    spec: { tag: "rate_limit_recommendations", label: "rate limit recommendation" },
    service: new RateLimitRecommendationsService() as unknown as EntityServiceLike,
    meta: rateLimitRecommendationMeta,
    permissions: {
      meta: [Permission.BEDIVERE_RATE_LIMIT_RECOMMENDATION_READ_ALL],
      list: [Permission.BEDIVERE_RATE_LIMIT_RECOMMENDATION_READ_ALL],
      get: [Permission.BEDIVERE_RATE_LIMIT_RECOMMENDATION_READ_SINGLE],
      audit: [Permission.BEDIVERE_RATE_LIMIT_RECOMMENDATION_READ_AUDIT],
    },
  },
];
