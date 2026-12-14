/**
 * Storage catalog domain services — one DomainService per entity,
 * transport-free, consumed by the entity router. Config-only
 * scaffolding (T3 artifact transcription); entity-specific business
 * logic lands with the pipeline slices (S4.3+).
 */
import { DomainService } from "@primebrick/dal-pg";
import { entityActor } from "../../db/entity-repo.js";
import {
  NamespaceEntity,
  ObjectEntity,
  ObjectVersionEntity,
  ObjectGrantEntity,
  AccessTicketEntity,
  ScanEventEntity,
  QuarantineCaseEntity,
  PublicAssetEntity,
  NotificationRuleEntity,
  S3CredentialEntity,
  MultipartUploadEntity,
} from "../../domain/entities/registry.js";
import {
  namespaceMeta,
  objectMeta,
  objectVersionMeta,
  objectGrantMeta,
  accessTicketMeta,
  scanEventMeta,
  quarantineCaseMeta,
  publicAssetMeta,
  notificationRuleMeta,
  s3CredentialMeta,
  multipartUploadMeta,
} from "./metas.js";

export class NamespacesService extends DomainService<NamespaceEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: NamespaceEntity,
      actor: entityActor,
      list: {
        meta: namespaceMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}

export class ObjectsService extends DomainService<ObjectEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: ObjectEntity,
      actor: entityActor,
      list: {
        meta: objectMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}

export class ObjectVersionsService extends DomainService<ObjectVersionEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: ObjectVersionEntity,
      actor: entityActor,
      list: {
        meta: objectVersionMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}

export class ObjectGrantsService extends DomainService<ObjectGrantEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: ObjectGrantEntity,
      actor: entityActor,
      list: {
        meta: objectGrantMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}

export class AccessTicketsService extends DomainService<AccessTicketEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: AccessTicketEntity,
      actor: entityActor,
      list: {
        meta: accessTicketMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}

export class ScanEventsService extends DomainService<ScanEventEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: ScanEventEntity,
      actor: entityActor,
      list: {
        meta: scanEventMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}

export class QuarantineCasesService extends DomainService<QuarantineCaseEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: QuarantineCaseEntity,
      actor: entityActor,
      list: {
        meta: quarantineCaseMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}

export class PublicAssetsService extends DomainService<PublicAssetEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: PublicAssetEntity,
      actor: entityActor,
      list: {
        meta: publicAssetMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}

export class NotificationRulesService extends DomainService<NotificationRuleEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: NotificationRuleEntity,
      actor: entityActor,
      list: {
        meta: notificationRuleMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}

export class S3CredentialsService extends DomainService<S3CredentialEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: S3CredentialEntity,
      actor: entityActor,
      list: {
        meta: s3CredentialMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}

export class MultipartUploadsService extends DomainService<MultipartUploadEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: MultipartUploadEntity,
      actor: entityActor,
      list: {
        meta: multipartUploadMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }
}
