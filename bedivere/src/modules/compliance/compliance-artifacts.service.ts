/**
 * ComplianceArtifactsService — `compliance_artifact` domain service on
 * DomainService. Owns every read/write of bedivere.compliance_artifacts:
 * the custody intake machine-door and the operator surface reads all pass
 * through here — never ad-hoc repositories.
 */
import { DomainService } from "@primebrick/dal-pg";
import { ComplianceArtifactEntity } from "../../domain/entities/compliance_artifact_entity.js";
import { entityActor } from "../../db/entity-repo.js";
import { complianceArtifactMeta } from "./compliance-artifact.meta.js";

export class ComplianceArtifactsService extends DomainService<ComplianceArtifactEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: ComplianceArtifactEntity,
      actor: entityActor,
      list: {
        meta: complianceArtifactMeta,
        defaultSort: { key: "created_at", dir: "desc" },
      },
    });
  }
}
