import { z } from "zod";
import { LANG_RE } from "@primebrick/sdk";

/**
 * `herald.send.email` — the ONE declaration of the request contract:
 * `z.infer` is the request type, `z.toJSONSchema` is the census/FE/docs
 * projection, `.parse()` is the mandatory runtime validation wired by the
 * route factory. `x_*` annotations ride in `.meta()` and land verbatim in
 * the emitted JSON Schema.
 *
 * Wire note: ext-json decodes every JSON integer as bigint — bigint
 * request fields are `z.bigint()` (the real wire type), emitted to the
 * census as `{"type":"integer"}` via the `unrepresentable` override below.
 */
export const SendEmailSchema = z.object({
  request_id: z.string().min(1).meta({
    description:
      "Unique id for this send — echoed back on herald.response.<request_id>. Generated per-dispatch via the `uuid` injector — platform-owned, never caller-authored.",
    x_inject: "uuid",
    x_not_editable: true,
  }),
  template_code: z.string().min(1).meta({
    x_help_key: "herald.callable.send.template_code",
    description:
      "Code of a row in the sender's template catalog (e.g. customer_high_value). Rendered with `variables`.",
    x_options: {
      api_url: "/svc/herald/api/v1/entities/email_template/list",
      api_verb: "GET",
      value_field: "code",
      label_field: "subject",
      icon: "mail",
      icon_color: "sky-500",
      icon_dashed: true,
    },
  }),
  language_iso: z.string().regex(LANG_RE).optional().meta({
    x_help_key: "herald.callable.send.language_iso",
    format: "lang",
    description:
      "The recipient's preferred email language (e.g. it-IT, en-US), when known. Leave unmapped when the source does not know it — the sender uses its configured default transactional communication language.",
    x_options: { values_source: "locales" },
  }),
  to: z.array(z.string().email()).min(1).meta({
    x_help_key: "herald.callable.send.to",
    description:
      "Who receives the email — one or more addresses. Map an event field carrying a single address or a whole list.",
  }),
  cc: z.array(z.string().email()).optional().meta({
    x_help_key: "herald.callable.send.cc",
    description:
      "Who is copied on the email — one or more addresses, visible to every recipient.",
  }),
  bcc: z.array(z.string().email()).optional().meta({
    x_help_key: "herald.callable.send.bcc",
    description:
      "Who is silently copied on the email — one or more addresses, hidden from other recipients.",
  }),
  variables: z.record(z.string(), z.unknown()).optional().meta({
    x_help_key: "herald.callable.send.variables",
    description:
      "Values the template's placeholders need — each placeholder picks where its value comes from. Suggested keys come from the selected template.",
    x_map_keys: { from: "template_code", prop: "variables" },
  }),
  entity_table: z.string().optional().meta({
    description:
      "Table the email relates to (e.g. customers) — recorded on the sender_log row for traceability.",
    x_semantic: "entity.table",
    x_not_editable: true,
  }),
  entity_uuid: z.string().optional().meta({
    description: "Uuid of the related entity row (see entity_table).",
    x_semantic: "entity.uuid",
    x_not_editable: true,
  }),
  initiated_by: z.string().optional().meta({
    description:
      "Audit metadata — the real session actor that triggered the send; recorded on sender_log. Explicit mapping only (e.g. `inject:session_actor`).",
    x_semantic: "actor.uuid",
    x_not_editable: true,
  }),
});

export type SendEmailRequest = z.infer<typeof SendEmailSchema>;

/** The census/FE/docs projection — `z.bigint()` emits as `integer` (the
 *  ext-json wire has no plain-number ints; every int decodes bigint). */
export const SEND_EMAIL_PAYLOAD_SCHEMA: Record<string, unknown> = z.toJSONSchema(
  SendEmailSchema,
  {
    unrepresentable: ({ zodSchema }) =>
      zodSchema._zod.def.type === "bigint" ? { type: "integer" } : "throw",
  },
);

export interface SendEmailResponse {
  request_id: string;
  success: boolean;
  provider_message_id?: string;
  error?: string;
  log_uuid?: string;
}

export interface WebhookUpdateRequest {
  provider: string;
  provider_message_id: string;
  status: string;
  error_message?: string;
}
