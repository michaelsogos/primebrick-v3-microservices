/**
 * Document-journey action routes (P9 — ratifiche utente 2026-12-28):
 *
 *   - `mark_document_opened` — the final delivery bubble: the owner lands on
 *     the authenticated explorer through the tracked mail deep-link and the
 *     shell records the FIRST open. Owner-verified inside the domain op —
 *     a forwarded link is worthless, a leaked token opens nothing for
 *     anybody but the owner, and the first open wins forever.
 *   - `document_delivery_info` — the dynamic-disclaimer source: how this
 *     installation delivers generated documents (`document_delivery_mode`),
 *     readable by any authenticated user because the export dialog must
 *     tell the user BEFORE they confirm. Read-only, no secrets: the mode
 *     is a user-visible behavior fact, never a configuration leak.
 *
 * Controllers are thin: auth + validation come from the factory, ONE service
 * call per handler, transport response only.
 */
import { z } from "zod";
import type { RpcRoute } from "@primebrick/sdk";
import { Permission } from "@primebrick/sdk";
import { GenerationLogsService } from "../../modules/generation-log/generation-logs.service.js";
import { BlaiseConfigService } from "../../services/blaise-config.js";

const markOpenedSchema = z.object({
  token: z.string().uuid(),
});

export const documentActionRoutes: RpcRoute[] = [
  {
    method: "POST",
    path: "/api/v1/actions/mark_document_opened",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Record the first open of a generated document",
      description:
        "Owner-only open tracking: the mail deep-link carries the row's unguessable tracking token; the write lands only for the row owner and only once — the final delivery bubble of the document journey.",
      tags: ["generation_logs"],
    },
    body: (raw) => markOpenedSchema.parse(raw),
    handler: async (ctx) => {
      const userUuid = ctx.user?.id;
      if (!userUuid || ctx.user?.isSystem) {
        return {
          _control: "response",
          status: 403,
          body: {
            type: "https://primebrick.io/errors/authenticated-user-required",
            title: "Authenticated user required",
            status: 403,
            detail: "Open tracking belongs to people — a machine caller has no document journey.",
            internal_code: "AUTHENTICATED_USER_REQUIRED",
          },
        };
      }
      const svc = new GenerationLogsService();
      const result = await svc.recordDocumentOpen((ctx.body as z.infer<typeof markOpenedSchema>).token, userUuid);
      if (!result) {
        // Existence-hiding: a wrong token, a foreign token and a nonexistent
        // token are the same answer — the endpoint is never an oracle of
        // which tokens exist.
        return {
          _control: "response",
          status: 404,
          body: {
            type: "https://primebrick.io/errors/document-open-not-recordable",
            title: "Not found",
            status: 404,
            detail: "Nothing was recorded.",
            internal_code: "DOCUMENT_OPEN_NOT_RECORDABLE",
          },
        };
      }
      return { recorded: true, opened_at: result.opened_at };
    },
  },
  {
    method: "GET",
    path: "/api/v1/actions/document_delivery_info",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: {
      summary: "Read how generated documents are delivered",
      description:
        "The document_delivery_mode of this installation — the dynamic-disclaimer source the export dialog reads before the user confirms. Any authenticated user may read it: it describes behavior they are about to experience, never a secret.",
      tags: ["generation_logs"],
    },
    handler: async () => {
      const config = new BlaiseConfigService();
      // Raw truth, never a faked default (data-model-conventions): a missing
      // mode is a broken installation — the pipeline itself already degrades
      // loudly in that state, the endpoint mirrors the same truth.
      const mode = await config.configValue("document_delivery_mode");
      return { mode };
    },
  },
];
