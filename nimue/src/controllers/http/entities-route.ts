/**
 * entities-route — canonical entity CRUD for the AI-owned entities:
 * `ai_model` and `ai_cerebellum`.
 *
 * Built exclusively through the SDK `makeEntityRouter` factory — the same
 * mandatory chain (auth → RBAC → validation → ONE service call → RFC 7807)
 * the BE's Express router enforced. Paths are identical to the former BE
 * routes so the BE→US `/svc/nimue` proxy is a pure transport hop:
 *
 *   /api/v1/entities/ai_model/meta|list|:uuid|restore|audit
 *   /api/v1/entities/ai_cerebellum/meta|list|:uuid|restore|audit
 *
 * Services are constructed at module scope in the declaration array below —
 * the DomainService constructor is I/O-free by doctrine, so resolution order
 * with `getDal()` inside `createMicroservice` is not a concern.
 *
 * MFA step-up on delete is intentionally NOT wired yet — it requires the
 * governed `auth.mfa.consume` correlation pattern (plan item B9). Delete
 * remains AUTHENTICATED_ADMIN-gated.
 */
import {
  Permission,
  type EntityRouteDecl,
  type EntityServiceLike,
} from "@primebrick/sdk";

import { AiModelsService } from "../../modules/ai-models/ai-models.service.js";
import { AiCerebellumService } from "../../modules/ai-cerebellum/ai-cerebellum.service.js";
import { aiModelMeta } from "../../modules/ai-models/ai_models.meta.js";
import { aiCerebellumMeta } from "../../modules/ai-cerebellum/ai_cerebellum.meta.js";
import {
  AiModelListQuerySchema,
  AiModelCreateBodySchema,
  AiModelUpdateBodySchema,
  AiModelAuditQuerySchema,
} from "../../modules/ai-models/dto.js";
import {
  AiCerebellumListQuerySchema,
  AiCerebellumCreateBodySchema,
  AiCerebellumUpdateBodySchema,
  AiCerebellumAuditQuerySchema,
} from "../../modules/ai-cerebellum/dto.js";
import { entityOnlyWriteBody } from "../../modules/shared/validation.js";
import { ConversationsService } from "../../services/conversations.service.js";
import { MessagesService } from "../../services/messages.service.js";

const AiModelCreateWrite = entityOnlyWriteBody(AiModelCreateBodySchema);
const AiModelUpdateWrite = entityOnlyWriteBody(AiModelUpdateBodySchema);
const AiCerebellumCreateWrite = entityOnlyWriteBody(AiCerebellumCreateBodySchema);
const AiCerebellumUpdateWrite = entityOnlyWriteBody(AiCerebellumUpdateBodySchema);

const readPerms = [Permission.AUTHENTICATED_USER];
const writePerms = [Permission.AUTHENTICATED_ADMIN];

/** Entity declarations — makeServiceRoutes derives BOTH the CRUD routers
 *  and their OpenAPI path blocks from this single config set. */
export const aiEntityDecls: EntityRouteDecl[] = [
  {
    entityName: "ai_model",
    // nav:false — user-ratified 2026-12-14, implemented Batch B 2026-12-17:
    // the standard list/create pages die (leaf + routes → 404), the custom
    // console at /system/nimue/console is the only management surface. The
    // entity API is unaffected — the console consumes all five operations.
    nav: false,
    spec: { tag: "ai_models" },
    service: new AiModelsService() as unknown as EntityServiceLike,
    meta: aiModelMeta,
    permissions: {
      meta: readPerms,
      list: readPerms,
      get: readPerms,
      create: writePerms,
      update: writePerms,
      delete: writePerms,
      restore: writePerms,
      audit: writePerms,
    },
    schemas: {
      listQuery: (q) => AiModelListQuerySchema.parse(q),
      createBody: (b) => AiModelCreateWrite.parse(b) as { entity: Record<string, unknown> },
      updateBody: (b) => AiModelUpdateWrite.parse(b) as { entity: Record<string, unknown> },
      auditQuery: (q) => AiModelAuditQuerySchema.parse(q),
    },
  },
  {
    entityName: "ai_cerebellum",
    // nav:false — cerebellum is managed inside the custom models page together
    // with ai_model, never as its own list leaf. Its table name is singular
    // (convention debt — the AI-rework plan carries the rename note); the
    // derived leaf would violate R1 and the brick would never enroll.
    nav: false,
    spec: { tag: "ai_cerebellum" },
    service: new AiCerebellumService() as unknown as EntityServiceLike,
    meta: aiCerebellumMeta,
    permissions: {
      meta: readPerms,
      list: readPerms,
      get: readPerms,
      create: writePerms,
      update: writePerms,
      delete: writePerms,
      restore: writePerms,
      audit: writePerms,
    },
    schemas: {
      listQuery: (q) => AiCerebellumListQuerySchema.parse(q),
      createBody: (b) => AiCerebellumCreateWrite.parse(b) as { entity: Record<string, unknown> },
      updateBody: (b) => AiCerebellumUpdateWrite.parse(b) as { entity: Record<string, unknown> },
      auditQuery: (q) => AiCerebellumAuditQuerySchema.parse(q),
    },
  },
  // ── Ownership-scoped surfaces (ai-module-vertical-stream D1) ─────────
  // The platform's first ONLY_MINE entities. The gate stays the
  // AUTHENTICATED_USER sentinel verbatim — every user may use the
  // assistant, and protection comes from the ownership binding ALONE,
  // never from grants (a grant-gated personal surface would be the exact
  // "authenticated is too broad" mistake dressed up). The escalation
  // permissions (`nimue.ai_conversation.read.all` etc.) open support/admin
  // visibility; nothing else does. No writes are declared: creation is
  // implicit in the chat wire, messages are pipeline-coupled, and the
  // title rename UI never shipped — undeclared ops never register.
  {
    entityName: "ai_conversation",
    nav: false,
    spec: { tag: "conversations" },
    service: new ConversationsService() as unknown as EntityServiceLike,
    permissions: {
      list: readPerms,
      get: readPerms,
      delete: readPerms,
    },
  },
  {
    entityName: "ai_message",
    nav: false,
    spec: { tag: "conversations" },
    service: new MessagesService() as unknown as EntityServiceLike,
    permissions: {
      list: readPerms,
      get: readPerms,
    },
  },
];
