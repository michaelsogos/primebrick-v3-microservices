/**
 * entities-route — canonical entity CRUD for the `herald` schema
 * entities, behind the SDK `makeEntityRouter` factory (auth → RBAC →
 * validation → ONE service call → RFC 7807). The BE `/svc/herald`
 * proxy makes it a pure transport hop.
 *
 *   /api/v1/entities/provider/meta|list|:uuid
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

import { ProvidersService } from "../../modules/providers/providers.service.js";
import { providerMeta } from "../../modules/providers/provider.meta.js";
import { TemplatesService } from "../../modules/templates/templates.service.js";
import { templateMeta } from "../../modules/templates/template.meta.js";
import { NotificationRulesService } from "../../modules/rules/rules.service.js";
import { notificationRuleMeta } from "../../modules/rules/notification-rule.meta.js";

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
export const heraldEntityDecls: EntityRouteDecl[] = [
  {
    entityName: "provider",
    // nav:false — the module authors the provider nav leaves/routes explicitly;
    // auto-derivation would duplicate them with unseated table-key labels.
    nav: false,
    spec: { tag: "providers", label: "email provider" },
    service: new ProvidersService() as unknown as EntityServiceLike,
    meta: providerMeta,
    // Auditable columns (created_by/updated_at/version) are stamped — the
    // entity intentionally has NO providers_audit trail table, so no
    // audit route/collaboration surface is exposed.
    permissions: {
      meta: [Permission.HERALD_PROVIDER_READ_ALL],
      list: [Permission.HERALD_PROVIDER_READ_ALL],
      get: [Permission.HERALD_PROVIDER_READ_SINGLE, Permission.HERALD_PROVIDER_READ_ALL],
      create: [Permission.HERALD_PROVIDER_CREATE_SINGLE],
      update: [Permission.HERALD_PROVIDER_UPDATE_SINGLE],
      delete: [Permission.HERALD_PROVIDER_DELETE_SINGLE],
    },
    schemas: { createBody: entityBody, updateBody: entityBody },
  },
  {
    entityName: "email_template",
    // nav:false — templates use the authored /templates surfaces; table-name
    // derivation would invent a parallel /email_templates tree and raw keys.
    nav: false,
    spec: { tag: "templates", label: "email template" },
    service: new TemplatesService() as unknown as EntityServiceLike,
    meta: templateMeta,
    // Same audit-columns-without-trail contract as provider — no
    // email_templates_audit table exists BY REQUIREMENT.
    permissions: {
      meta: [Permission.HERALD_EMAIL_TEMPLATE_READ_ALL],
      list: [Permission.HERALD_EMAIL_TEMPLATE_READ_ALL],
      get: [Permission.HERALD_EMAIL_TEMPLATE_READ_SINGLE, Permission.HERALD_EMAIL_TEMPLATE_READ_ALL],
      create: [Permission.HERALD_EMAIL_TEMPLATE_CREATE_SINGLE],
      update: [Permission.HERALD_EMAIL_TEMPLATE_UPDATE_SINGLE],
      delete: [Permission.HERALD_EMAIL_TEMPLATE_DELETE_SINGLE],
    },
    schemas: { createBody: entityBody, updateBody: entityBody },
  },
  {
    entityName: "notification_rule",
    nav: false,
    spec: { tag: "notification_rules", label: "notification rule" },
    service: new NotificationRulesService() as unknown as EntityServiceLike,
    meta: notificationRuleMeta,
    permissions: {
      meta: [Permission.HERALD_NOTIFICATION_RULE_READ_ALL],
      list: [Permission.HERALD_NOTIFICATION_RULE_READ_ALL],
      get: [Permission.HERALD_NOTIFICATION_RULE_READ_SINGLE, Permission.HERALD_NOTIFICATION_RULE_READ_ALL],
      create: [Permission.HERALD_NOTIFICATION_RULE_CREATE_SINGLE],
      update: [Permission.HERALD_NOTIFICATION_RULE_UPDATE_SINGLE],
      delete: [Permission.HERALD_NOTIFICATION_RULE_DELETE_SINGLE],
      restore: [Permission.HERALD_NOTIFICATION_RULE_RESTORE_SINGLE],
    },
    schemas: { createBody: entityBody, updateBody: entityBody },
  },
];
