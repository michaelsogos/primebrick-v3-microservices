/**
 * entities-route — canonical entity CRUD for the service's schema
 * entities, behind the SDK `makeEntityRouter` factory (auth → RBAC →
 * validation → ONE service call → RFC 7807). The BE `/svc/<code>` proxy
 * makes it a pure transport hop.
 *
 *   /api/v1/entities/document_template|generation_request|generation_log/...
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

import { DocumentTemplatesService } from "../../modules/document-template/document-templates.service.js";
import { documentTemplateMeta } from "../../modules/document-template/document-template.meta.js";
import { GenerationRequestsService } from "../../modules/generation-request/generation-requests.service.js";
import { generationRequestMeta } from "../../modules/generation-request/generation-request.meta.js";
import { GenerationLogsService } from "../../modules/generation-log/generation-logs.service.js";
import { generationLogMeta } from "../../modules/generation-log/generation-log.meta.js";

const readPerms = [Permission.AUTHENTICATED_USER];
const writePerms = [Permission.AUTHENTICATED_ADMIN];

/**
 * `{entity}` write envelope — strict, no `translations` sibling (piggyback
 * translation writes are gateway-owned; a US entity route must not accept
 * them — same contract as the BE's `entityOnlyWriteBody`).
 */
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
  return { entity: body.entity as Record<string, unknown> };
}

/** Entity declarations — makeServiceRoutes derives BOTH the CRUD routers
 *  and their OpenAPI path blocks from this single config set. */
export const blaiseEntityDecls: EntityRouteDecl[] = [
  {
    entityName: "document_template",
    spec: { tag: "document_templates", label: "document template" },
    service: new DocumentTemplatesService() as unknown as EntityServiceLike,
    meta: documentTemplateMeta,
    schemas: { createBody: entityBody, updateBody: entityBody },
    permissions: {
      meta: readPerms, list: readPerms, get: readPerms,
      create: writePerms, update: writePerms,
      delete: writePerms, restore: writePerms, audit: writePerms,
      bulkDelete: writePerms, bulkRestore: writePerms, bulkUpdate: writePerms,
    },
  },
  {
    entityName: "generation_request",
    spec: { tag: "generation_requests", label: "generation request" },
    service: new GenerationRequestsService() as unknown as EntityServiceLike,
    meta: generationRequestMeta,
    schemas: { createBody: entityBody, updateBody: entityBody },
    // Machine queue, never user surface (ratifica 2026-12-24): the user's
    // processing view IS the staged generation_log — the request rows are the
    // brick's internal work queue and read admin-only. The nav leaf disappears
    // for users by permission construction.
    permissions: {
      meta: writePerms, list: writePerms, get: writePerms,
      create: writePerms, update: writePerms,
      delete: writePerms, restore: writePerms, audit: writePerms,
      bulkDelete: writePerms, bulkRestore: writePerms, bulkUpdate: writePerms,
    },
  },
  {
    entityName: "generation_log",
    spec: { tag: "generation_logs", label: "generation log" },
    service: new GenerationLogsService() as unknown as EntityServiceLike,
    meta: generationLogMeta,
    schemas: { createBody: entityBody, updateBody: entityBody },
    permissions: {
      meta: readPerms, list: readPerms, get: readPerms,
      create: writePerms, update: writePerms,
      delete: writePerms, restore: writePerms, audit: writePerms,
      bulkDelete: writePerms, bulkRestore: writePerms, bulkUpdate: writePerms,
    },
  },
];
