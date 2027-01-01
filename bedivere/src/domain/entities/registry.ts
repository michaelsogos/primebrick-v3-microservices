/**
 * Register every @Entity class so database patch tooling can scan them
 * (`db:meta:compare`, `db:check`, `partitionMaintenance`, dbPatches).
 *
 * `ServiceRegistryRefEntity` is deliberately ABSENT: it projects the
 * foreign-schema platform census `public.service_registry` — the patch
 * tooling must never manage a table this brick does not own.
 */
import "reflect-metadata";

import { ConfigEntryEntity } from "./config_entry_entity.js";
import { SecurityAnomalyEntity } from "./security_anomaly_entity.js";
import { ComplianceArtifactEntity } from "./compliance_artifact_entity.js";
import { RateLimitMeasurementEntity } from "./rate_limit_measurement_entity.js";
import { RateLimitRecommendationEntity } from "./rate_limit_recommendation_entity.js";
import { SecurityIncidentEntity } from "./security_incident_entity.js";
import { ConformityEventEntity } from "./conformity_event_entity.js";

export const ENTITY_REGISTRY = [
  ConfigEntryEntity,
  SecurityAnomalyEntity,
  ComplianceArtifactEntity,
  RateLimitMeasurementEntity,
  RateLimitRecommendationEntity,
  SecurityIncidentEntity,
  ConformityEventEntity,
] as const;

export {
  ConfigEntryEntity,
  SecurityAnomalyEntity,
  ComplianceArtifactEntity,
  RateLimitMeasurementEntity,
  RateLimitRecommendationEntity,
  SecurityIncidentEntity,
  ConformityEventEntity,
};
