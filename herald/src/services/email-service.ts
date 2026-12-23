import Handlebars from "handlebars";
import { logger, runWithSession, NatsClient, ValidationError, extJsonParse, extJsonStringify } from "@primebrick/sdk";
import { BrevoClient, type BrevoEmailRequest } from "../providers/brevo.js";
import type { SendEmailRequest, SendEmailResponse } from "../controllers/nats-sub/types.js";
import { ProviderEntity, EmailTemplateEntity, EmailTemplateSectionEntity, SenderLogEntity, ConfigEntryEntity } from "../domain/entities/registry.js";
import { DomainService, Filter, field, NotFoundError, Project } from "@primebrick/dal-pg";
import { actorSession, entityActor } from "../db/entity-repo.js";
import { openSecuredFieldForService } from "../db/dal.js";
import { renderEmail } from "../modules/templates/render-pipeline.js";
import {
  resolveComposition,
  resolveTemplateWithFallback,
  type CompositionStore,
} from "../modules/templates/template-composition.js";

/**
 * Email execution reliability — the taken-charge state machine.
 *
 * The durable fire means "taken in charge", NOT "executed": the NATS ack
 * happens after the `pending` sender_log row exists (the row IS the work
 * item, captured verbatim in `request_payload`). Execution against Brevo
 * is asynchronous and owned by THIS service — never by the broker:
 *
 *   pending → sending → sent | failed
 *
 * Recovery: the sweeper (boot + interval) re-dispatches rows stuck in
 * `pending` (crash between accept and dispatch) and rows stuck in
 * `sending` past the staleness bound (crash mid-dispatch). The stale-
 * `sending` re-dispatch accepts a duplicate-risk over silent loss —
 * the platform doctrine ranks a lost email as the worse failure, and
 * no transport mechanism can close the crash-exactly-after-Brevo-accepted
 * window anyway.
 */

/** A row in `sending` older than this is a crashed dispatch — re-dispatch. */
const STALE_SENDING_MS = 10 * 60 * 1000;

/**
 * Uniform secret-variable redaction (user directive 2026-12-21 — T1):
 * any template variable declared `secret: true` in the template's variables
 * metadata has its VALUE replaced with the [redacted] marker in every
 * persisted copy — the interpolated body AND the request payload — at
 * terminal states. The email actually sent is never touched: redaction
 * happens only on the persistence path, after dispatch. Declared-per-template,
 * zero hardcoded names — one rule for every template present and future.
 * The 8-char floor avoids degenerate replacements destroying audit content.
 */
const REDACTED = "[redacted]";
function redactSecretValue(content: string | null, secretValues: string[]): string | null {
  if (content === null || content === undefined) return content;
  let out = content;
  for (const value of secretValues) {
    if (typeof value === "string" && value.length >= 8) {
      out = out.split(value).join(REDACTED);
    }
  }
  return out;
}
function secretValuesOf(variablesDecl: unknown, renderVariables: Record<string, unknown> | undefined): string[] {
  if (!variablesDecl || typeof variablesDecl !== "object" || !renderVariables) return [];
  const values: string[] = [];
  for (const [name, decl] of Object.entries(variablesDecl as Record<string, unknown>)) {
    if (decl && typeof decl === "object" && (decl as { secret?: unknown }).secret === true) {
      const v = renderVariables[name];
      if (typeof v === "string") values.push(v);
    }
  }
  return values;
}
function redactPayloadSecrets<T>(payload: T, secretValues: string[]): T {
  if (secretValues.length === 0 || !payload || typeof payload !== "object") return payload;
  const clone = extJsonParse(extJsonStringify(payload)) as Record<string, unknown>;
  if (clone.variables && typeof clone.variables === "object") {
    const variables = { ...(clone.variables as Record<string, unknown>) };
    for (const [k, v] of Object.entries(variables)) {
      if (typeof v === "string" && v.length >= 8 && secretValues.includes(v)) variables[k] = REDACTED;
    }
    clone.variables = variables;
  }
  return clone as T;
}


export class EmailService extends DomainService<SenderLogEntity & Record<string, unknown>> {
  private brevoClient: BrevoClient | null = null;

  constructor(brevoClient?: BrevoClient) {
    super({
      entity: SenderLogEntity,
      actor: entityActor,
      // No list meta — sender_log is internal telemetry, never served to
      // FE; empty searchableKeys = no search surface.
      list: { searchableKeys: [], filterableKeys: new Set() },
    });
    if (brevoClient) {
      this.brevoClient = brevoClient;
    }
    // No ENV dependency — BrevoClient is constructed per-request from the
    // provider config loaded from the herald.providers table.
    // Admin users set up the Brevo provider (api_key, api_endpoint, etc.)
    // via the FE → POST/PUT /api/v1/providers.
  }

  /**
   * Taken-charge write — persist the work item as a `pending` sender_log
   * row carrying the full request verbatim, THEN the handler returns and
   * the durable ack can happen. The UNIQUE(request_id) constraint is the
   * domain-native dedupe backstop: a redelivered fire conflicts on insert
   * and is absorbed as already-queued (the first copy owns the execution).
   */
  /** Config entry read — the herald config_entries table is the ARCH store;
   *  absent key means default-applies (never an error: the guard must be
   *  fail-safe, and fail-safe here means RESTRICT). */
  private async readConfigValue(key: string): Promise<string | undefined> {
    try {
      const row = await this.svcFor(ConfigEntryEntity).find<ConfigEntryEntity>(null, {
        filters: [Filter.fieldValue(field(ConfigEntryEntity, "key"), "=", key)],
      });
      return (row as unknown as { value?: string })?.value;
    } catch (err) {
      if (err instanceof NotFoundError) return undefined;
      throw err;
    }
  }

  /**
   * Outbound domain policy — user directive 2026-12-21, post-Brevo-incident:
   * test/development mail must never again reach a real provider with
   * fabricated recipients. Protection by CONSTRUCTION, never by luck (the
   * dead API key that saved the sender reputation was luck). The guard is
   * config-driven, useful in production exactly as in dev:
   *   outbound_restrict_to_whitelist — bool, DEFAULT TRUE (absent = restricted;
   *     fail-safe is always the stricter posture)
   *   outbound_domain_whitelist — comma-separated domains, DEFAULT
   *     "primebrick.dev"; with restrict=false the gate is open ("tana libera
   *     tutti" — the ratified escape hatch).
   * Violations throw BEFORE acceptance: no provider contact, a loud error in
   * the caller's face — AND a terminal "blocked" audit row in sender_log
   * (T3b): the block is audit-visible without entering the dispatch lane.
   */
  private async enforceOutboundDomainPolicy(request: SendEmailRequest): Promise<void> {
    const restrictRaw = await this.readConfigValue("outbound_restrict_to_whitelist");
    const restrict = restrictRaw === undefined ? true : restrictRaw.trim().toLowerCase() !== "false";
    if (!restrict) return;
    const whitelistRaw = await this.readConfigValue("outbound_domain_whitelist");
    const whitelist = (whitelistRaw ?? "primebrick.dev")
      .split(",")
      .map((d) => d.trim().toLowerCase())
      .filter((d) => d.length > 0);
    const offenders: string[] = [];
    for (const addr of [...request.to, ...(request.cc ?? []), ...(request.bcc ?? [])]) {
      const domain = addr.split("@")[1]?.toLowerCase() ?? "";
      if (!whitelist.includes(domain)) offenders.push(addr);
    }
    if (offenders.length > 0) {
      throw new ValidationError(
        `outbound domain policy violation — recipient(s) outside the whitelist (${whitelist.join(",")}): ${offenders.join(",")}. ` +
          `Set herald config outbound_restrict_to_whitelist=false to open the gate, or extend outbound_domain_whitelist. The send was NEVER accepted.`,
        "HERALD_OUTBOUND_DOMAIN_POLICY",
      );
    }
  }

  async acceptSend(request: SendEmailRequest, actorId?: string): Promise<SendEmailResponse> {
    return runWithSession(actorSession(actorId ?? "system:herald"), async () => {
      // Provider resolution ahead of the guard — cheap indexed read, and the
      // audit row needs the provider uuid (NOT NULL) even for a blocked send.
      const config = await this.resolveProvider();
      // the outbound domain policy fires FIRST — before acceptance, before
      // any provider contact: a blocked send never enters the dispatch lane.
      // But it DOES enter the audit surface (T3b): an auditor must see the
      // attempt — recipients, payload, reason — in a terminal "blocked" row.
      try {
        await this.enforceOutboundDomainPolicy(request);
      } catch (guardError) {
        try {
          // custody holds inside the audit row too: the payload is redacted
          // by template declaration exactly like the dispatch terminal writes —
          // a blocked ceremony send must not persist the share either.
          const template = await this.resolveTemplate(request).catch(() => null);
          const secretVals = template
            ? secretValuesOf((template as { variables?: unknown }).variables, request.variables as Record<string, unknown> | undefined)
            : [];
          const auditedPayload = redactPayloadSecrets(request, secretVals) as unknown as Record<string, unknown>;
          await this.svc.create({
            entity_uuid: request.entity_uuid ?? null,
            type: "email",
            provider_uuid: config.uuid,
            status: "blocked",
            request_id: request.request_id,
            request_payload: auditedPayload,
            error_message: String((guardError as Error)?.message ?? guardError),
            senders: {},
            recipients: { to: request.to, cc: request.cc, bcc: request.bcc },
          });
        } catch (auditError) {
          logger.warn(`blocked-send audit row write failed — the guard throw still stands: ${(auditError as Error)?.message}`, { tags: ["email-service"] });
        }
        throw guardError;
      }
      try {
        const row = await this.svc.create({
          entity_uuid: request.entity_uuid ?? null,
          type: "email",
          provider_uuid: config.uuid,
          status: "pending",
          request_id: request.request_id,
          request_payload: request as unknown as Record<string, unknown>,
          senders: {},
          recipients: { to: request.to, cc: request.cc, bcc: request.bcc },
        });
        return { request_id: request.request_id, success: true, log_uuid: row.uuid };
      } catch (error) {
        if (error instanceof Error && /request_id_key|duplicate key/i.test(error.message)) {
          logger.info(`Duplicate send request absorbed: ${request.request_id}`, { tags: ["email-service"] });
          return { request_id: request.request_id, success: true };
        }
        throw error;
      }
    });
  }

  /**
   * Asynchronous execution — resolve template, render, dispatch to Brevo,
   * transition the row to its terminal state, publish the async outcome
   * on `herald.response.<request_id>`. Idempotent entry: a row not in
   * `pending` is owned elsewhere or done — skipped.
   */
  async dispatchRow(rowUuid: string, actorId?: string): Promise<void> {
    return runWithSession(actorSession(actorId ?? "system:herald"), async () => {
      const row = (await this.svc.find(null, {
        filters: [Filter.fieldValue(field(SenderLogEntity, "uuid"), "=", rowUuid)],
      })) as SenderLogEntity | null;
      if (!row || row.status !== "pending" || !row.request_payload) return;

      // Claim before dispatch — single-replica queue semantics make the
      // race theoretical, the sweeper is the only other writer.
      await this.svc.update(rowUuid, { status: "sending", status_changed_at: new Date() });

      const request = row.request_payload as unknown as SendEmailRequest;
      let renderedHtml: string | null = null;
      let renderedText: string | null = null;
      let redactedHtml: string | null = null;
      let redactedText: string | null = null;
      let redactedPayload: unknown = null;
      let templateUuid: string | null = null;
      try {
        const config = await this.resolveProvider();
        // writeMode:"only" vertical read (S3 credential precedent — the ONE
        // sanctioned escape): the secret never travels generic read paths,
        // so the dispatch reads the ciphertext through an EXPLICIT
        // code-authored projection and opens it service-side with the
        // row-subject DEK. The provider API demands the plaintext; the
        // plaintext never leaves this process — it is the dispatch credential,
        // never a response value, never logged.
        const client = this.brevoClient ?? new BrevoClient(
          await this.openProviderApiKey(config.uuid),
          config.api_endpoint ?? "https://api.brevo.com/v3",
        );
        const template = await this.resolveTemplate(request);
        templateUuid = template.uuid;
        const renderVariables = await this.resolveRenderVariables(request);
        const subject = Handlebars.compile(template.subject || "")(renderVariables);
        let htmlContent: string;
        let textContent: string;
        if (template.content_mjml) {
          // R3 cutover: the mjml pipeline owns rendering — composition is
          // lazy-resolved from shared fragments, the text version is
          // auto-generated unless the template carries a text_override.
          const composition = await resolveComposition(this.compositionStore, template);
          const rendered = await renderEmail(composition, renderVariables, {
            text_override: template.text_override || undefined,
          });
          htmlContent = rendered.html;
          textContent = rendered.text;
        } else {
          // legacy expand-contract lane: rows without content_mjml (test
          // litter, unmigrated data) compile the old inline bodies.
          htmlContent = Handlebars.compile(template.body_html || "")(renderVariables);
          textContent = Handlebars.compile(template.body_text || "")(renderVariables);
        }
        renderedHtml = htmlContent;
        renderedText = textContent;
        // terminal-persistence redaction — computed HERE so both the sent and
        // the failed write paths inherit it; the provider-facing content is
        // never touched (dispatch already used the true values above).
        const secretVals = secretValuesOf((template as { variables?: unknown }).variables, renderVariables);
        redactedHtml = redactSecretValue(htmlContent, secretVals);
        redactedText = redactSecretValue(textContent, secretVals);
        redactedPayload = redactPayloadSecrets(request, secretVals);

        const brevoRequest: BrevoEmailRequest = {
          to: request.to.map((email) => ({ email })),
          cc: request.cc?.map((email) => ({ email })),
          bcc: request.bcc?.map((email) => ({ email })),
          subject,
          htmlContent,
          textContent,
          sender: config.from_email ? { email: config.from_email, name: config.from_name || undefined } : undefined,
          replyTo: config.reply_to ? { email: config.reply_to } : undefined,
        };
        const brevoResponse = await client.sendEmail(brevoRequest);
        await this.svc.update(rowUuid, {
          status: "sent",
          provider_message_id: brevoResponse.messageId,
          template_uuid: templateUuid,
          senders: { from: config.from_email },
          interpolated_sent_message: redactedHtml || redactedText,
          request_payload: redactedPayload ?? undefined,
          sent_at: new Date(),
          status_changed_at: new Date(),
        });
        await this.publishOutcome(request, { request_id: request.request_id, success: true, provider_message_id: brevoResponse.messageId, log_uuid: rowUuid });
      } catch (error) {
        logger.error("Error dispatching email", { tags: ["email-service"], error });
        // `interpolated_sent_message`/`template_uuid` are populated even on
        // failure (when available) — the log stays debuggable and E2E tests
        // can retrieve the rendered OTP when Brevo is faked/down.
        await this.svc.update(rowUuid, {
          status: "failed",
          template_uuid: templateUuid,
          interpolated_sent_message: redactedHtml || redactedText || renderedHtml || renderedText,
          request_payload: redactedPayload ?? undefined,
          error_message: error instanceof Error ? error.message : "Unknown error",
          status_changed_at: new Date(),
        }).catch((logError) => logger.error("Error updating failed email row", { tags: ["email-service"], error: logError }));
        await this.publishOutcome(request, {
          request_id: request.request_id,
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    });
  }

  /**
   * Sweeper — the self-reliability loop. Re-dispatches rows stuck in
   * `pending` (crash between accept and dispatch) and rows stuck in
   * `sending` past the staleness bound (crash mid-dispatch: duplicate-risk
   * accepted over silent loss, per doctrine).
   */
  async sweepPending(actorId?: string): Promise<void> {
    try {
      const pending = (await this.svc.query<SenderLogEntity>(null, {
        filters: [Filter.fieldValue(field(SenderLogEntity, "status"), "=", "pending")],
      })) as unknown as SenderLogEntity[];
      const sending = (await this.svc.query<SenderLogEntity>(null, {
        filters: [Filter.fieldValue(field(SenderLogEntity, "status"), "=", "sending")],
      })) as unknown as SenderLogEntity[];
      const staleBefore = Date.now() - STALE_SENDING_MS;
      const rows = [
        ...pending,
        ...sending.filter((r) => {
          const changed = r.status_changed_at ? new Date(r.status_changed_at).getTime() : 0;
          return changed < staleBefore;
        }),
      ];
      for (const row of rows) {
        // Stale-sending rows are reset to pending first so dispatchRow's
        // status gate accepts them.
        if (row.status === "sending") {
          await this.svc.update(row.uuid, { status: "pending" }).catch(() => {});
        }
        await this.dispatchRow(row.uuid, actorId).catch((error) =>
          logger.error("Sweep dispatch failed", { tags: ["email-service"], error }),
        );
      }
      if (rows.length > 0) {
        logger.info(`Sweeper re-dispatched ${rows.length} stuck email(s)`, { tags: ["email-service"] });
      }
    } catch (error) {
      logger.error("Sweeper iteration failed", { tags: ["email-service"], error });
    }
  }

  private async publishOutcome(request: SendEmailRequest, response: SendEmailResponse): Promise<void> {
    // The response subject is an asynchronous outcome notification — the
    // fire is durable, the response is ephemeral correlation for whoever
    // is listening (declared contract: `herald.response.<request_id>`).
    await NatsClient.publishEphemeralLossy(`herald.response.${request.request_id}`, response).catch((error) =>
      logger.error("Outcome publish failed", { tags: ["email-service"], error }),
    );
  }

  private async resolveProvider(): Promise<ProviderEntity> {
    try {
      return (await this.svcFor(ProviderEntity).find<ProviderEntity>(null, {
        filters: [Filter.fieldValue(field(ProviderEntity, "provider"), "=", "brevo")],
      }))!;
    } catch (err) {
      if (err instanceof NotFoundError) {
        throw new Error("No email configuration found for Brevo — admin must configure the Brevo provider via FE");
      }
      throw err;
    }
  }

  /** Open the provider api_key for SERVER-SIDE dispatch consumption — the
   *  writeMode:"only" sanctioned escape (S3 credential precedent): explicit
   *  code-authored projection of the ciphertext column, then the row-subject
   *  DEK opens it in-process. The plaintext never leaves this method's caller
   *  (the BrevoClient constructor), is never logged, never serialized. */
  private async openProviderApiKey(providerUuid: string): Promise<string> {
    const row = await this.svcFor(ProviderEntity).find<Record<string, unknown>>(
      [
        Project.field(field(ProviderEntity, "uuid")),
        Project.field(field(ProviderEntity, "api_key")),
      ] as never,
      {
        filters: [Filter.fieldValue(field(ProviderEntity, "uuid"), "=", providerUuid)],
        throwIfNotFound: false,
      },
    );
    const ciphertext = row?.api_key as string | undefined;
    if (!ciphertext) {
      throw new Error(`provider ${providerUuid} secret unreadable — configure the api_key (rotation = rewrite)`);
    }
    return openSecuredFieldForService({ subject: providerUuid, ciphertext });
  }

  /** Governed CompositionStore over svcFor — no raw SQL in the service
   *  layer; every lookup goes through the entity-service machinery. */
  private readonly compositionStore: CompositionStore = {
    template: async (code, language) => {
      try {
        return (await this.svcFor(EmailTemplateEntity).find<EmailTemplateEntity>(null, {
          filters: [
            Filter.fieldValue(field(EmailTemplateEntity, "code"), "=", code),
            Filter.fieldValue(field(EmailTemplateEntity, "language_iso"), "=", language),
          ],
        })) as EmailTemplateEntity ?? null;
      } catch (err) {
        if (err instanceof NotFoundError) return null;
        throw err;
      }
    },
    section: async (code, kind, language) => {
      for (const lang of language === "en-US" ? ["en-US"] : [language, "en-US"]) {
        try {
          const row = await this.svcFor(EmailTemplateSectionEntity).find<EmailTemplateSectionEntity>(null, {
            filters: [
              Filter.fieldValue(field(EmailTemplateSectionEntity, "code"), "=", code),
              Filter.fieldValue(field(EmailTemplateSectionEntity, "kind"), "=", kind),
              Filter.fieldValue(field(EmailTemplateSectionEntity, "language_iso"), "=", lang),
            ],
          });
          if (row) return row.mjml_source;
        } catch (err) {
          if (!(err instanceof NotFoundError)) throw err;
        }
      }
      return null;
    },
    configValue: async (key) => {
      try {
        const row = await this.svcFor(ConfigEntryEntity).find<ConfigEntryEntity>(null, {
          filters: [Filter.fieldValue(field(ConfigEntryEntity, "key"), "=", key)],
        });
        return (row as unknown as { value?: string })?.value;
      } catch (err) {
        if (err instanceof NotFoundError) return undefined;
        throw err;
      }
    },
  };

  private async resolveTemplate(request: SendEmailRequest): Promise<EmailTemplateEntity> {
    // Request fields are camelCase (NATS contract); entity/DB columns are snake_case.
    // Ratified L2=B chain: explicit recipient language → org-default config → en-US.
    return (await resolveTemplateWithFallback(
      this.compositionStore,
      request.template_code,
      request.language_iso,
    )) as EmailTemplateEntity;
  }

  /**
   * Render variables — Herald-owned config supplies defaults only.
   * Caller-provided variables always win (ratified D-C1); a missing config
   * row contributes nothing rather than inventing a literal fallback.
   */
  private async resolveRenderVariables(request: SendEmailRequest): Promise<Record<string, unknown>> {
    const supportEmail = await this.compositionStore.configValue("support_email");
    const assetsBaseUrl = await this.resolveAssetsBaseUrl();
    return {
      ...(supportEmail ? { support_email: supportEmail } : {}),
      ...(assetsBaseUrl ? { assets_base_url: assetsBaseUrl } : {}),
      ...(request.variables ?? {}),
    };
  }

  /**
   * assets_base_url resolution (S-ASSETS, user-ratified semantics 2026-12-19):
   * the public-asset serving prefix every transactional template consumes.
   *
   *   1. a present config row wins — the admin correction is always final
   *   2. absent → lazy auto-derivation: the avalon peer endpoint (config
   *      `avalon_base_url`, the same peer-endpoint pattern as be_base_url)
   *      plus the serving-route convention — then the derived value is
   *      WRITTEN BACK as a config row, because the admin must SEE what the
   *      system decided to be able to correct it
   *   3. no avalon_base_url either → nothing is invented: the variable is
   *      absent and the render shows the gap (a broken image is a visible
   *      failure; a silently wrong URL is an invisible one)
   *
   * When the plane moves behind a CDN/tunnel or onto an external object
   * store, the admin corrects the row — or deletes it and the next render
   * re-derives. Future lane note: derivation should ultimately consume
   * avalon's own plane truth (registry/propagation) rather than the peer
   * endpoint — ledgered in arch-object-storage.
   */
  private async resolveAssetsBaseUrl(): Promise<string | undefined> {
    const existing = await this.compositionStore.configValue("assets_base_url");
    if (existing) return existing;
    const avalonBase = await this.compositionStore.configValue("avalon_base_url");
    if (!avalonBase) {
      logger.warn("assets_base_url unresolvable — neither the config row nor avalon_base_url exist; transactional asset images will render broken until configured", { tags: ["email-service"] });
      return undefined;
    }
    const derived = `${avalonBase.replace(/\/+$/, "")}/api/v1/actions/serve_public_asset?key=`;
    try {
      await this.svcFor(ConfigEntryEntity).create({
        key: "assets_base_url",
        value: derived,
        type: "string",
        reserved: false,
      } as never);
      logger.info(`assets_base_url auto-derived and materialized: ${derived}`, { tags: ["email-service"] });
    } catch (err) {
      // Concurrent derivation race — the other writer won; the row now
      // exists and the next read converges. Never fail a render for this.
      logger.warn("assets_base_url derivation write-back raced — converging on next render", { tags: ["email-service"], error: (err as Error).message });
    }
    return derived;
  }

  /**
   * render_template_preview business logic — the render pipeline WITHOUT
   * dispatch: same template resolution, same variable resolution, same mjml
   * composition as a real send. Admin-facing witness surface (S-ASSETS T8)
   * and the future template-editor preview seam — never sends anything.
   */
  async renderPreview(input: { template_code: string; language_iso: string; variables?: Record<string, unknown> }): Promise<{ html: string; text: string; subject: string }> {
    return runWithSession(actorSession("system:herald"), async () => {
      const template = await resolveTemplateWithFallback(this.compositionStore, input.template_code, input.language_iso);
      if (!template) throw new Error(`template '${input.template_code}' (${input.language_iso}) not found`);
      const renderVariables = await this.resolveRenderVariables({
        template_code: input.template_code,
        language_iso: input.language_iso,
        to: [],
        request_id: "preview",
        variables: input.variables,
      } as SendEmailRequest);
      const subject = Handlebars.compile(template.subject || "")(renderVariables);
      if (template.content_mjml) {
        const composition = await resolveComposition(this.compositionStore, template);
        const rendered = await renderEmail(composition, renderVariables, {
          text_override: template.text_override || undefined,
        });
        return { html: rendered.html, text: rendered.text, subject };
      }
      return {
        html: Handlebars.compile(template.body_html || "")(renderVariables),
        text: Handlebars.compile(template.body_text || "")(renderVariables),
        subject,
      };
    });
  }

  /**
   * Legacy synchronous entry — the durable path is acceptSend + dispatchRow;
   * this composes the two for callers/tests that need the terminal outcome.
   */
  async sendEmail(request: SendEmailRequest, actorId?: string): Promise<SendEmailResponse> {
    const accepted = await this.acceptSend(request, actorId);
    if (!accepted.log_uuid) return accepted;
    await this.dispatchRow(accepted.log_uuid, actorId);
    const row = (await this.svc.find(null, {
      filters: [Filter.fieldValue(field(SenderLogEntity, "uuid"), "=", accepted.log_uuid)],
    })) as SenderLogEntity | null;
    if (row?.status === "sent") {
      return { request_id: request.request_id, success: true, provider_message_id: row.provider_message_id, log_uuid: row.uuid };
    }
    return { request_id: request.request_id, success: false, error: row?.error_message ?? "Unknown error" };
  }
}
