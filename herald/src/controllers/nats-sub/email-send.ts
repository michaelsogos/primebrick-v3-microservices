import { makeNatsRoutes, Permission, logger } from "@primebrick/sdk";
import {
  SendEmailSchema,
  SEND_EMAIL_PAYLOAD_SCHEMA,
  type SendEmailRequest,
  type SendEmailResponse,
} from "./types.js";

const EMAIL_SEND_SUBJECT = "herald.send.email";

/**
 * Inbound email work item. Two-layer inbound model enforced by the SDK
 * factory: FIRST the sealed-envelope provenance (only a service holding vault-derived keys can produce it —
 * "a legitimate service may talk to herald"), THEN the user layer ("is this actor allowed
 * to send email"): AuthUser resolution + RBAC HERALD_SEND.
 * Valid provenance with missing/insufficient user context is denied — service
 * identity never authorizes a user-context operation.
 *
 * The payload contract is `SendEmailSchema` (types.ts) — `{schema, parse}`
 * lists the route in `endpoints.callables` AND wires mandatory runtime
 * validation; an unvalidated callable is undeclarable.
 */
export async function subscribeToEmailSendRequests(
  handleSendEmail: (request: SendEmailRequest, actorId?: string) => Promise<SendEmailResponse>,
): Promise<void> {
  logger.info(`Subscribed to ${EMAIL_SEND_SUBJECT}`, { tags: ["nats-sub"] });

  await makeNatsRoutes<SendEmailRequest>(
    [
      {
        subject: EMAIL_SEND_SUBJECT,
        // Durable work-item — JetStream at-least-once + systemic dedupe;
        // the stream/consumer wiring is owned by the factory.
        durable: true,
        // Work item: exactly one herald replica processes each request.
        queue: "herald",
        // Mixed archetype (WP-B sentinel): user sends ride the operator's
        // HERALD_SEND_EMAIL permission; auth-lane sends (welcome emails,
        // kms ceremony shares) ride the synthetic system identity — the
        // sentinel is the ONLY machine door, explicitly declared.
        permissions: [Permission.HERALD_SEND_EMAIL, Permission.SYSTEM_PROCESS],
        payload_schema: {
          schema: SEND_EMAIL_PAYLOAD_SCHEMA,
          parse: (raw) => SendEmailSchema.parse(raw),
        },
        label_key: "herald.callable.send.label",
        description_key: "herald.callable.send.desc",
        handler: async ({ request }) => {
          logger.debug(`Received email send request: ${request.request_id}`, { tags: ["nats-sub"] });
          // Taken-charge first — the ack after this handler means the work
          // item is durably persisted, NOT executed. Execution is the
          // service's own asynchronous responsibility (sweeper-backed);
          // the outcome is published on `herald.response.<request_id>`
          // when the dispatch actually finishes.
          return await handleSendEmail(request, request.initiated_by);
        },
      },
    ],
    { serviceCode: "herald" },
  );
}
