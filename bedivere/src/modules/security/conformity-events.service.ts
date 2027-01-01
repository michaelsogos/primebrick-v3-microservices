/**
 * ConformityEventsService — `conformity_event` domain service on
 * DomainService. Owns every read/write of bedivere.conformity_events:
 * the register birth actions, the guarded transitions and the console
 * reads all pass through here — never ad-hoc repositories.
 */
import { DomainService, field, Filter } from "@primebrick/dal-pg";
import { ConformityEventEntity } from "../../domain/entities/registry.js";
import { entityActor } from "../../db/entity-repo.js";
import { conformityEventMeta } from "./conformity-event.meta.js";

export class ConformityEventsService extends DomainService<ConformityEventEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: ConformityEventEntity,
      actor: entityActor,
      list: {
        meta: conformityEventMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }

  /** The register row governing a subject, or null — absence is the normal
   *  state of the world: the register measures human work, so most subjects
   *  carry no row at all. */
  async findBySubject(subjectType: string, subjectUuid: string): Promise<Record<string, unknown> | null> {
    const rows = await this.svc.query(
      null,
      {
        filters: [
          Filter.fieldValue(field(ConformityEventEntity, "subject_type" as never), "=", subjectType),
          Filter.fieldValue(field(ConformityEventEntity, "subject_uuid" as never), "=", subjectUuid),
        ],
      },
    );
    return Array.isArray(rows) && rows.length > 0 ? (rows[0] as Record<string, unknown>) : null;
  }

  /** Every live register row governing anomaly subjects — sparse by human
   *  nature: decisions are bounded by human work, reading them whole is the
   *  correct economics (the posture aggregation joins in-process). */
  async listAnomalyEvents(): Promise<Record<string, unknown>[]> {
    const rows = await this.svc.query(
      null,
      {
        filters: [Filter.fieldValue(field(ConformityEventEntity, "subject_type" as never), "=", "anomaly")],
      },
    );
    return (rows ?? []) as Record<string, unknown>[];
  }
}
