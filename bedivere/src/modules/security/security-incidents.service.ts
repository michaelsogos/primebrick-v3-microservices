/**
 * SecurityIncidentsService — `security_incident` domain service on
 * DomainService. Owns every read/write of bedivere.security_incidents:
 * the open action, the guarded transitions and the operator console
 * reads all pass through here — never ad-hoc repositories.
 */
import { DomainService, field, Filter } from "@primebrick/dal-pg";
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

  /** Every incident not yet CLOSED — sparse by nature (a breach is a rare
   *  legal event), so full rows are the correct economics: the posture
   *  countdown rides these rows directly. */
  async listOpen(): Promise<Record<string, unknown>[]> {
    const rows = await this.svc.query(
      null,
      {
        filters: [Filter.fieldValue(field(SecurityIncidentEntity, "state" as never), "!=", "CLOSED")],
      },
    );
    return (rows ?? []) as Record<string, unknown>[];
  }
}
