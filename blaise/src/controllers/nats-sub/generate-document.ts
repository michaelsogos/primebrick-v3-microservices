import { makeNatsRoutes, Permission, logger } from "@primebrick/sdk";
import { GenerateDocumentSchema, GENERATE_DOCUMENT_PAYLOAD_SCHEMA, type GenerateDocumentRequest } from "./types.js";

const GENERATE_DOCUMENT_SUBJECT = "blaise.generate.document";

/**
 * Inbound generation trigger. Pure machine door: the ONLY permission is the
 * SYSTEM_PROCESS sentinel — generation is service-initiated work (trigger
 * services, orchestrating bricks), never a user-context operation at this
 * surface. Sealed-envelope provenance is enforced by the SDK factory BEFORE
 * the permission layer: only a service holding vault-derived keys can even
 * reach the check.
 *
 * Taken-charge contract (herald precedent): the handler persists the queue
 * row — the JetStream ack after this handler means durably queued, NOT
 * rendered. Rendering is the sweeper's asynchronous responsibility.
 */
export async function subscribeToGenerateDocument(
  accept: (request: GenerateDocumentRequest, actorId?: string) => Promise<string>,
): Promise<void> {
  logger.info(`Subscribed to ${GENERATE_DOCUMENT_SUBJECT}`, { tags: ["nats-sub"] });

  await makeNatsRoutes<GenerateDocumentRequest>(
    [
      {
        subject: GENERATE_DOCUMENT_SUBJECT,
        // Durable work-item — JetStream at-least-once + systemic dedupe;
        // the stream/consumer wiring is owned by the factory.
        durable: true,
        // Work item: exactly one blaise replica processes each trigger.
        queue: "blaise",
        permissions: [Permission.SYSTEM_PROCESS],
        payload_schema: {
          schema: GENERATE_DOCUMENT_PAYLOAD_SCHEMA,
          parse: (raw) => GenerateDocumentSchema.parse(raw),
        },
        label_key: "blaise.callable.generate.label",
        description_key: "blaise.callable.generate.desc",
        handler: async ({ request }) => {
          logger.debug(`Received generation trigger for template: ${request.template_code}`, { tags: ["nats-sub"] });
          // Actor is never the payload's requester — that user is who the
          // document is FOR, not who performs the machine write. The accept
          // falls back to the brick's system identity, the honest machine
          // attribution.
          return await accept(request);
        },
      },
    ],
    { serviceCode: "blaise" },
  );
}
