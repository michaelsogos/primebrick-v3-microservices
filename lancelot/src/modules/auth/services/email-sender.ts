/**
 * Email sender helper — publishes email send requests to the herald
 * microservice via NATS.
 *
 * Herald subscribes to `herald.send.email` (the human door) and handles
 * template rendering + Brevo API delivery. This helper is fire-and-forget:
 * it publishes the request and does NOT wait for a response.
 *
 * If NATS is not connected, the email is silently skipped (logged as a warning).
 * Email delivery is NOT critical to the invitation flow — the token + OTP
 * still work, the user just won't receive the email. The admin can resend.
 */

import { logger, buildNatsAuthHeaders, getAuthConfig, getSession, systemAuthUser } from "@primebrick/sdk";
import { NatsClient } from "@primebrick/sdk";
import { randomUUID } from "crypto";

export interface SendEmailParams {
  template_code: string;
  language_iso: string;
  to: string[];
  variables?: Record<string, unknown>;
}

/**
 * Publish an email send request to the herald microservice via NATS.
 * Fire-and-forget — does not wait for delivery confirmation.
 */
export async function sendEmail(params: SendEmailParams): Promise<void> {
  if (!NatsClient.isConnected()) {
    logger.warn(
      `NATS not connected — skipping email send (template: ${params.template_code}, to: ${params.to.join(", ")})`,
    { tags: ["auth"] });
    return;
  }

  const request = {
    request_id: randomUUID(),
    template_code: params.template_code,
    language_iso: params.language_iso,
    to: params.to,
    variables: params.variables,
    // Audit metadata: the real session actor when the send was triggered
    // inside a request, else the service code. The authorizing identity on
    // the wire is the synthetic is_system user (service-initiated sends
    // have no acting user — governed by the is_system lane on the sealed fabric).
    initiated_by: getSession()?.actor ?? "primebrick-api",
  };

  try {
    const authHeaders = buildNatsAuthHeaders(
      systemAuthUser(request.initiated_by),
      await getAuthConfig(),
    );
    await NatsClient.publish("herald.send.email", request, authHeaders);
  } catch (err) {
    logger.error(
      `Failed to publish email send request to NATS (template: ${params.template_code}):`,
      { tags: ["auth"], error: err });
  }
}
