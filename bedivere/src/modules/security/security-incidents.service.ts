/**
 * SecurityIncidentsService — `security_incident` domain service on
 * DomainService. Owns every read/write of bedivere.security_incidents:
 * the open action, the guarded transitions and the operator console
 * reads all pass through here — never ad-hoc repositories.
 */
import { DomainService } from "@primebrick/dal-pg";
import { SecurityIncidentEntity } from "../../domain/entities/registry.js";
import { entityActor } from "../../db/entity-repo.js";
import { securityIncidentMeta } from "./security-incident.meta.js";

export class SecurityIncidentsService extends DomainService<SecurityIncidentEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: SecurityIncidentEntity,
      actor: entityActor,
      list: {
        meta: securityIncidentMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}
