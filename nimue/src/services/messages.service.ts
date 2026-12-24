/**
 * MessagesService — the canonical read surface of `nimue.ai_messages`
 * (ai-module-vertical-stream D1).
 *
 * READ-ONLY by design: messages are written exclusively inside the chat
 * pipeline (`ConversationsService.insertMessage` — insert + parent
 * watermark stamp in ONE deferred statement, a coupling no generic write
 * path may ever express). The entity surface exposes list/get only; write
 * permissions are never declared, so the routes never register.
 *
 * Ownership: `created_by` of a message IS the conversation owner verbatim
 * (assistant replies are written inside the user's request — the actor is
 * the user, never the model), so the ONLY_MINE binding applies directly,
 * with no parent join. The escalation grants open support/admin
 * visibility (`nimue.ai_message.read.all` / `.read.single`).
 */
import { DomainService } from "@primebrick/dal-pg";
import { entityActor, entityPermissions } from "../db/entity-repo.js";
import { AiMessageEntity } from "../domain/entities/ai_message_entity.js";

type MessagesT = AiMessageEntity & Record<string, unknown>;

export class MessagesService extends DomainService<MessagesT> {
  constructor() {
    super({
      entity: AiMessageEntity as never,
      actor: entityActor,
      permissions: entityPermissions,
      ownership: { field: "created_by", scope: "nimue.ai_message" },
      // Headless surface — the assistant panel consumes the entity API
      // directly; no meta-served list page exists or is wanted.
      list: {
        searchableKeys: [],
        filterableKeys: new Set(["conversation_uuid", "created_by", "role"]),
        defaultSort: { key: "created_at", dir: "asc" },
      },
    });
  }
}
