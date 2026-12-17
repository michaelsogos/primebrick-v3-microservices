/**
 * actions-route — the CRM domain operations that are not entity CRUD.
 *
 *   POST /api/v1/actions/anonymize-customer — the oblio (piece 9 ratified):
 *   crypto-shredding of the customer's full ownership chain in one atomic
 *   transaction. Step-up MFA enforced declaratively (route.mfa — the
 *   rpc-router consumes the single-use action authorization); permission
 *   `customer.anonymize.single`; the entity_op declaration drives the FE
 *   action chrome (CTA icon/visibility) from the served meta.
 *
 * The end-user semantics: the person's data stops existing physically —
 * unreadable for anyone, forever — while the business shell (code, status,
 * dates) remains. Idempotent: repeating the operation on an already-erased
 * customer is a success no-op.
 */

import { Permission, type RpcRoute } from "@primebrick/sdk";
import { z } from "zod";
import { CustomersService } from "../../modules/customers/customers.service.js";

const anonymizeBodySchema = z.object({ uuid: z.string().uuid() });
function anonymizeBody(raw: unknown): { uuid: string } {
  return anonymizeBodySchema.parse(raw);
}

function actorOf(ctx: { user?: { id?: string | null } | null }): string {
  const id = ctx.user?.id;
  if (typeof id === "string" && id.length > 0) return id;
  return "system";
}

export const crmActionsRoutes: RpcRoute[] = [
  {
    method: "POST",
    path: "/api/v1/actions/anonymize-customer",
    entity_op: {
      entity: "customer",
      op: "anonymize",
      cta: {
        icon: "shield-x",
        color: "destructive",
        row_key: "uuid",
        translation_key: "crm.customers.actions.anonymize",
        // visible only while never-anonymized: `null` in values matches the
        // write-once stamp being absent — the gate closes forever after the
        // oblio (core visible_on null-semantics, M7.1).
        visible_on: { field: "anonymized_at", values: [null] },
        // CRITICAL severity ⇒ mandatory confirm gate + irreversible chrome —
        // a one-click irreversible oblivion is not acceptable.
        confirm_key: "crm.customers.actions.anonymize_confirm",
        irreversible: true,
      },
    },
    permissions: [Permission.CUSTOMER_ANONYMIZE_SINGLE],
    mfa: { action: "anonymize", target_resource: "customer" },
    openapi: {
      summary: "Anonymize a customer (oblio)",
      description:
        "Body: { uuid } — irreversibly crypto-shreds the customer's personal data chain " +
        "(root + owned contacts/addresses including soft-deleted rows) in one atomic transaction. " +
        "The business shell remains with anonymized_at stamped; the secured values stop existing " +
        "physically for everyone, including audit history. Step-up MFA required. Idempotent.",
      tags: ["customers", "actions"],
    },
    body: anonymizeBody,
    handler: async (ctx) => {
      const b = ctx.body as { uuid: string };
      return new CustomersService().anonymize(b.uuid, actorOf(ctx));
    },
  },
];
