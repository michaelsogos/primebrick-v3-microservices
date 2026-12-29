import { z } from "zod";

/**
 * `blaise.generate.document` — the ONE declaration of the generation trigger
 * contract: `z.infer` is the request type, `.parse()` the mandatory runtime
 * validation wired by the route factory.
 *
 * Taken-charge semantics (herald precedent): a valid trigger means the work
 * is durably persisted in blaise.generation_requests — execution is the
 * sweeper's asynchronous responsibility, never the ack's.
 */
export const GenerateDocumentSchema = z.object({
  generation_uuid: z.string().uuid().optional().meta({
    description:
      "Caller-minted generation identity (P8 async export channel): the owner brick mints the uuid so its 202 ack is truthful before the publish round-trip. When absent the accept mints one. Idempotency key by construction — same uuid, same generation.",
  }),
  template_code: z.string().min(1).meta({
    description:
      "Code of a row in blaise.document_templates (e.g. gdpr-registry). The template source is re-read from avalon at render time — edits go live without restart.",
  }),
  payload: z.record(z.string(), z.unknown()).meta({
    description:
      "The data the template renders — passed verbatim as ONE JSON string in sys.inputs.payload; the template decides what to consume, never the brick.",
  }),
  requester_user_uuid: z.string().uuid().optional().meta({
    description:
      "The user the document is generated for, when the trigger carries one — delivery targeting rides this in T4; T3 stages into the brick drive.",
  }),
});

export type GenerateDocumentRequest = z.infer<typeof GenerateDocumentSchema>;

export const GENERATE_DOCUMENT_PAYLOAD_SCHEMA = z.toJSONSchema(GenerateDocumentSchema);
