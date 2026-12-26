/**
 * SecurityAnomaliesService — `security_anomaly` domain service on
 * DomainService. Owns every read/write of bedivere.security_anomalies:
 * the intake machine-door, the operator console reads and the audit
 * chained writes all pass through here — never ad-hoc repositories.
 */
import { DomainService } from "@primebrick/dal-pg";
import { SecurityAnomalyEntity } from "../../domain/entities/registry.js";
import { entityActor } from "../../db/entity-repo.js";
import { securityAnomalyMeta } from "./security-anomaly.meta.js";

export class SecurityAnomaliesService extends DomainService<SecurityAnomalyEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: SecurityAnomalyEntity,
      actor: entityActor,
      list: {
        meta: securityAnomalyMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}
