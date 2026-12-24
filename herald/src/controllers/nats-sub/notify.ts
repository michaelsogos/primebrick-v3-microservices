import { makeNatsRoutes, serviceLaneVerify, logger } from "@primebrick/sdk";
import { z } from "zod";
import { SendEmailSchema, type SendEmailRequest, type SendEmailResponse } from "./types.js";

/**
 * `herald.notify` — the MACHINE door of the notification system
 * (arch-notification-system S2): the intake the armed rule triggers fire
 * into. `herald.send.email` stays the HUMAN door (user-context RBAC) —
 * this lane is custom-verify service-only (`permissions: []` +
 * serviceLaneVerify), which is exactly what makes it system-friendly by
 * declaration for the trigger lane-coherence gate: a `run_as:"system"`
 * trigger targeting it is writable, stable, and never degrades with human
 * grant churn.
 *
 * The payload contract REUSES the send contract verbatim — the armed
 * trigger's payload_map compiles the same shape — plus the optional rule
 * correlation key. Processing is the same taken-charge pipeline in-process:
 * persist-then-dispatch, sweeper-backed, never a NATS roundtrip back onto
 * ourselves.
 */
const NOTIFY_SUBJECT = "herald.notify";

export const NotifySchema = SendEmailSchema.extend({
  rule_uuid: z.string().uuid().optional().meta({
    description: "Correlation key of the notification rule whose armed trigger produced this notification.",
    x_not_editable: true,
  }),
  channel: z.string().optional().meta({
    description: "Notification channel — v1 supports 'email' only; the taxonomy stays open for push/in-app.",
  }),
});
export const NOTIFY_PAYLOAD_SCHEMA = z.toJSONSchema(NotifySchema);
export type NotifyRequest = z.infer<typeof NotifySchema>;

export async function subscribeToNotifyRequests(
  handleNotify: (request: NotifyRequest, actorId?: string) => Promise<SendEmailResponse>,
): Promise<void> {
  logger.info(`Subscribed to ${NOTIFY_SUBJECT}`, { tags: ["nats-sub"] });
  await makeNatsRoutes<NotifyRequest>(
    [
      {
        subject: NOTIFY_SUBJECT,
        durable: true,
        queue: "herald",
        permissions: [], // `verify` replaces the user chain — service-only machine lane
        verify: serviceLaneVerify,
        payload_schema: {
          schema: NOTIFY_PAYLOAD_SCHEMA,
          parse: (raw) => NotifySchema.parse(raw),
        },
        label_key: "herald.callable.notify.label",
        description_key: "herald.callable.notify.desc",
        handler: async ({ request }) => {
          logger.debug(`Received notify request: ${request.request_id}`, { tags: ["nats-sub"] });
          if (request.channel !== undefined && request.channel !== "email") {
            throw new Error(`herald.notify channel "${request.channel}" is not handled in v1 — email only`);
          }
          return await handleNotify(request, request.initiated_by);
        },
      },
    ],
    { serviceCode: "herald" },
  );
}

/** Strip the intake-only keys — the downstream pipeline consumes the exact
 *  send contract. */
export function notifyToSendRequest(request: NotifyRequest): SendEmailRequest {
  const { rule_uuid: _rule_uuid, channel: _channel, ...send } = request;
  return send;
}
