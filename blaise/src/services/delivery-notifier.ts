/**
 * delivery-notifier — the R.1 notification chain: a document delivered into
 * a user's personal drive produces an email whose payload is a LINK to the
 * authenticated files page, never the file, never a bearer capability.
 *
 * The chain is deliberately thin because the machinery already exists:
 *   - herald's machine door (`herald.send.email`, SYSTEM_PROCESS sentinel)
 *     is the ratified service entry point — avalon's share flow precedent
 *   - the recipient's email resolves through the read-only user_profiles
 *     projection (platform-shared table, legal by construction)
 *   - the link is config-built: `frontend_url` + the authenticated explorer
 *     route `/avalon/files/personal` — browser-plane, never mesh-plane
 *
 * `document_delivery_mode` is declared config (ratifica R.1: email-link is
 * the default; attachment/immediate-download are admin opt-ins). Modes the
 * platform cannot fulfill yet are not silently approximated: the notifier
 * warns loudly and sends nothing — the document stays delivered regardless,
 * the notification is auxiliary to it, never the reverse.
 */
import { DomainService, Filter, field } from "@primebrick/dal-pg";
import { NatsClient, logger, buildNatsAuthHeaders, systemAuthUser, getAuthConfig } from "@primebrick/sdk";
import { UserDirectoryRefEntity } from "../domain/entities/user_directory_ref_entity.js";
import { GenerationRequestEntity } from "../domain/entities/registry.js";
import { entityActor } from "../db/entity-repo.js";
import type { BlaiseConfigService } from "./blaise-config.js";

export class DeliveryNotifier extends DomainService<GenerationRequestEntity & Record<string, unknown>> {
  constructor(private readonly config: BlaiseConfigService) {
    super({
      entity: GenerationRequestEntity,
      actor: entityActor,
      list: { searchableKeys: [], filterableKeys: new Set() },
    });
  }

  /** Resolve the recipient's email through the platform-shared identity
   *  projection. Missing user or missing email is a loud null — the caller
   *  skips the notification, never guesses an address. */
  async resolveRecipientEmail(userUuid: string): Promise<string | null> {
    const row = await this.svcFor(UserDirectoryRefEntity as never).find<{ email?: string }>(null, {
      filters: [Filter.fieldValue(field(UserDirectoryRefEntity, "uuid"), "=", userUuid)],
      throwIfNotFound: false,
    });
    const email = (row as { email?: string } | null)?.email;
    return typeof email === "string" && email.includes("@") ? email : null;
  }

  /** Notify the recipient that their document is ready. Fire-and-forget by
   *  design: herald's durable pipeline owns retries and the sender_log audit;
   *  a publish failure here is a warning, never a generation failure — the
   *  document is already in the user's drive, that truth does not roll back. */
  async notifyDocumentReady(input: {
    recipient_user_uuid: string;
    file_name: string;
    generated_at: Date;
    request_uuid: string;
    actor: string;
    /** Explorer path of the delivered file (`Downloads/<name>`) — the mail
     *  deep-links INTO the explorer at that file (T7 `?path=` contract),
     *  never the generic drive root (P9 ratifica utente 2026-12-28). */
    file_path?: string | null;
    /** The open-tracking magic code minted at row birth — carried as `?oc=`
     *  in the deep-link (UTM mechanics: the URL is ours, authentication is
     *  still required, the code only records the first owner landing as the
     *  final delivery bubble). */
    tracking_token?: string | null;
  }): Promise<void> {
    const mode = await this.config.configValue("document_delivery_mode");
    if (mode !== "email-link") {
      logger.warn(
        `document_delivery_mode '${mode}' is not servable yet — notification skipped loudly, the document stays delivered (ratifica R.1: only email-link exists today)`,
        { tags: ["delivery-notifier"] },
      );
      return;
    }
    const email = await this.resolveRecipientEmail(input.recipient_user_uuid);
    if (!email) {
      logger.warn(`recipient ${input.recipient_user_uuid} has no resolvable email — notification skipped`, { tags: ["delivery-notifier"] });
      return;
    }
    const frontendUrl = await this.config.configValue("frontend_url");
    if (!frontendUrl) {
      logger.warn("frontend_url config missing — notification link unbuildable, skipped loudly", { tags: ["delivery-notifier"] });
      return;
    }
    try {
      if (!NatsClient.isConnected()) {
        logger.warn("NATS disconnected — notification publish skipped, sender_log will show the silence", { tags: ["delivery-notifier"] });
        return;
      }
      // P9 deep-link (ratifica): the mail lands the owner ON the delivered
      // file inside the authenticated explorer — `?path=` is the ratified T7
      // deep-link contract, `?oc=` the open-tracking magic code. Both are
      // query-encoded: a file name with spaces or unicode must survive the
      // round trip byte-exact.
      const params = new URLSearchParams();
      if (input.file_path) params.set("path", input.file_path);
      if (input.tracking_token) params.set("oc", input.tracking_token);
      const qs = params.toString();
      const filesLink = `${frontendUrl}/avalon/files/personal${qs ? `?${qs}` : ""}`;
      const request = {
        request_id: crypto.randomUUID(),
        template_code: "document_ready",
        to: [email],
        variables: {
          file_name: input.file_name,
          files_link: filesLink,
          generated_at: input.generated_at.toISOString().slice(0, 10),
        },
        entity_table: "generation_requests",
        entity_uuid: input.request_uuid,
        initiated_by: input.actor,
      };
      const authHeaders = buildNatsAuthHeaders(systemAuthUser(input.actor), await getAuthConfig());
      await NatsClient.publish("herald.send.email", request, authHeaders);
      logger.info(`document_ready notification published for ${input.request_uuid} → ${email}`, { tags: ["delivery-notifier"] });
    } catch (error) {
      logger.warn(`notification publish failed: ${error instanceof Error ? error.message : error} — the document stays delivered regardless`, { tags: ["delivery-notifier"] });
    }
  }
}
