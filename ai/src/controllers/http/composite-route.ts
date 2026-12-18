import type { ServerResponse } from "node:http";
import { join } from "node:path";
import { createSseWriter, extJsonStringify, mapDalError, Permission, type RpcRoute } from "@primebrick/sdk";
import { aiConfig } from "../../config/ai-config.js";
import { HealthCheckAdapter } from "../../adapters/health-check-adapter.js";
import { orchestrate, type CallerToolDef } from "../../services/orchestrator.js";
import type { ModelMessage } from "ai";
import { ConversationsService } from "../../services/conversations.service.js";
import { FeedbackService } from "../../services/feedback.service.js";
import { TelemetryService } from "../../services/telemetry.service.js";
import { runEmbeddingPipeline } from "../../services/embedding-pipeline.js";
import { DocsPackReindexService } from "../../services/docs-pack-reindex.service.js";
import { getDocsIndexStatus } from "../../services/docs-index-status.js";
import { getEmbeddingProvider } from "../../services/embedding-provider.js";
import { checkRateLimit } from "../../services/rate-limiter.js";

/**
 * AI routes — the ONLY shape allowed by createMicroservice: declared once as
 * RpcRoute[] and served through makeServiceRoutes (auth → RBAC →
 * validation → handler → RFC 7807 baked in). The same table feeds the
 * OpenAPI spec inside src/service-routes.ts, so the published spec can
 * never drift from what is served.
 *
 *   GET  /api/v1/ai/health                          — AI-specific health (LLM connectivity + model info)
 *   POST /api/v1/actions/ai-chat                     — chat endpoint (streaming via SSE)
 *   GET  /api/v1/ai/conversations                    — list user's conversations
 *   POST /api/v1/ai/conversations                    — create a new conversation
 *   GET  /api/v1/ai/conversations/:uuid              — get a conversation with its messages
 *   PATCH /api/v1/ai/conversations/:uuid             — update conversation title
 *   DELETE /api/v1/ai/conversations/:uuid            — delete a conversation
 *   POST /api/v1/ai/feedback                         — thumbs up/down on a message
 *   GET  /api/v1/ai/feedback                         — list feedback + stats
 *   GET  /api/v1/ai/telemetry                        — admin telemetry
 *   POST /api/v1/ai/embed                            — server-side embedding for BE docs/search
 *   POST /api/v1/ai/reindex                          — admin: run the embedding pipeline
 */

// ─── Helpers ─────────────────────────────────────────────────────────────────

// DomainService ctors are I/O-free — module-scope instances are safe; the
// gateway resolves lazily at first use (after initDal in index.ts).
const conversations = new ConversationsService();
const feedback = new FeedbackService();
const telemetry = new TelemetryService();
const reindexer = new DocsPackReindexService();

interface ChatToolResult {
  tool_call_id: string;
  tool_name: string;
  output: unknown;
}

interface PersistedTurnBody {
  conversation_uuid?: string;
  messages: {
    role: "user" | "assistant" | "tool";
    content: { text?: string } & Record<string, unknown>;
    tokens_in?: number;
    tokens_out?: number;
  }[];
}

interface ChatBody {
  /** Absent on tool-loop continuations (the tool result IS the turn). */
  message?: string;
  conversation_uuid?: string;
  /** Full transcript for the LLM — caller-owned (includes tool messages). */
  history?: ModelMessage[];
  /** Caller-supplied tool defs (from GET /api/v1/system/mcp/tools). */
  tools?: CallerToolDef[];
  /** Results of client-tool calls the caller executed — persisted as
   *  role:"tool" rows so a reloaded conversation keeps the full loop. */
  tool_results?: ChatToolResult[];
}

/** Send a manual JSON error response (non-standard statuses the router doesn't own, e.g. 429). */
function sendError(res: ServerResponse, status: number, title: string, detail: string): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(extJsonStringify({ type: "https://primebrick.io/errors/" + title.toLowerCase().replace(/\s+/g, "-"), title, status, detail }));
}

// ─── Route declarations ─────────────────────────────────────────────────────

export const AI_ROUTES: RpcRoute[] = [
  {
    method: "GET",
    path: "/api/v1/ai/health",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: { summary: "AI service health", description: "LLM connectivity + model info.", tags: ["ai"] },
    handler: async () => {
      const llmBaseUrl = aiConfig("llm_base_url") ?? "http://localhost:8080/v1";
      const adapter = new HealthCheckAdapter();
      const llmHealth = await adapter.checkLlm(llmBaseUrl);
      return { ok: true, service: "ai", llm: llmHealth };
    },
  },

  {
    // Canonical action surface (ai-module-vertical-stream D2) — reached
    // through the generic service proxy at /svc/ai/api/v1/actions/ai-chat.
    method: "POST",
    path: "/api/v1/actions/ai-chat",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    streaming: "sse",
    body: (raw) => {
      const b = raw as { message?: unknown; tool_results?: unknown };
      const hasMessage = typeof b?.message === "string" && b.message.length > 0;
      const hasToolResults = Array.isArray(b?.tool_results) && b.tool_results.length > 0;
      if (!hasMessage && !hasToolResults) {
        throw new Error("Missing 'message' (or 'tool_results' for a tool-loop continuation).");
      }
      return b as ChatBody;
    },
    openapi: {
      summary: "Chat with AI (SSE streaming)",
      description: "Streams tokens via Server-Sent Events: text-delta, tool-call, tool-result, client-tool-call, finish, error. Returns X-Conversation-UUID header. The agentic loop is caller-driven: pass `tools` (defs from GET /system/mcp/tools), receive `client-tool-call` events, execute via POST /system/mcp/call, resubmit with `tool_results` + updated `history`.",
      tags: ["ai"],
      requestSchema: {
        type: "object",
        properties: {
          message: { type: "string" },
          conversation_uuid: { type: "string", format: "uuid" },
          history: { type: "array", items: { type: "object" } },
          tools: { type: "array", items: { type: "object" } },
          tool_results: { type: "array", items: { type: "object" } },
        },
      },
    },
    handler: async (ctx) => {
      const { res, req, sse, user } = ctx;
      const body = ctx.body as ChatBody;
      const userUuid = user!.id;

      const rateLimit = await checkRateLimit(userUuid);
      if (!rateLimit.allowed) {
        res.writeHead(429, {
          "Content-Type": "application/json",
          "Retry-After": String(rateLimit.retryAfter ?? 60),
        });
        res.end(extJsonStringify({
          type: "https://primebrick.io/errors/rate-limited",
          title: "Rate Limited",
          status: 429,
          detail: "Too many AI chat requests. Please try again later.",
          retry_after: rateLimit.retryAfter ?? 60,
        }));
        return;
      }

      // Get or create conversation
      let conversationUuid = body.conversation_uuid;
      if (!conversationUuid) {
        // Create a new conversation with the first message as title
        const title = (body.message ?? "tool call").slice(0, 80) + ((body.message?.length ?? 0) > 80 ? "…" : "");
        const conv = await conversations.createConversation({ actor: userUuid, title });
        conversationUuid = conv.uuid;
      } else {
        // Verify conversation ownership
        const conv = await conversations.getConversation(conversationUuid, userUuid);
        if (!conv) {
          sendError(res, 404, "Not Found", "Conversation not found or does not belong to this user.");
          return;
        }
      }

      // Persist caller-executed tool results (role "tool" rows — the loop
      // is caller-driven so only the client sees them execute).
      for (const tr of body.tool_results ?? []) {
        await conversations.insertMessage({
          conversation_uuid: conversationUuid,
          role: "tool",
          content: { tool_call_id: tr.tool_call_id, tool_name: tr.tool_name, output: tr.output },
          actor: userUuid,
        });
      }

      // Persist the user's message (absent on tool-loop continuations)
      if (body.message) {
        await conversations.insertMessage({
          conversation_uuid: conversationUuid,
          role: "user",
          content: { text: body.message },
          actor: userUuid,
        });
      }

      // Build the message history for the LLM — the caller supplies the
      // full transcript (tool result messages included).
      const messages: ModelMessage[] = body.history ?? [];
      if (body.message) {
        messages.push({ role: "user", content: body.message });
      }

      // The lazy ctx.sse writeHeads on first send — setHeader is still legal here.
      res.setHeader("X-Conversation-UUID", conversationUuid);

      const writer = sse!;

      // Handle client abort
      const abortController = new AbortController();
      req.on("close", () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });

      // Stream the response via the orchestrator
      await orchestrate(
        {
          userUuid,
          userLocale: "en",
          conversationUuid,
          callerTools: body.tools,
        },
        messages,
        {
          onTextDelta: (text) => {
            writer.send({ event: "text-delta", data: { text } });
          },
          onToolCall: (toolName, args) => {
            writer.send({ event: "tool-call", data: { tool: toolName, args } });
          },
          onToolResult: (toolName, result) => {
            writer.send({ event: "tool-result", data: { tool: toolName, result } });
          },
          onClientToolCall: (toolCallId, toolName, args) => {
            writer.send({ event: "client-tool-call", data: { tool_call_id: toolCallId, tool: toolName, args } });
          },
          onFinish: ({ text, tokensIn, tokensOut, steps }) => {
            writer.send({ event: "finish", data: { text, tokens_in: tokensIn, tokens_out: tokensOut, steps } });
            writer.close();
          },
          onError: (error) => {
            writer.send({ event: "error", data: { message: error.message } });
            writer.close();
          },
        },
      );
    },
  },

  {
    // Browser-placement write path — when inference runs INSIDE the user's
    // browser (L1 tier) the server never sees the turn happen, so durability
    // cannot stay implicit in the chat wire. The caller persists the
    // COMPLETED turn atomically: same coupled writes (message insert +
    // parent watermark in one deferred statement), same ownership scoping,
    // same row shapes as the orchestrated path — a rebuilt transcript is
    // indistinguishable regardless of where the brain ran. The server
    // validates shape and ownership, never content: the memory belongs to
    // the user, and a local brain is still the user's own conversation.
    method: "POST",
    path: "/api/v1/actions/ai-chat-turn",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    body: (raw) => {
      const b = raw as { conversation_uuid?: unknown; messages?: unknown };
      if (!Array.isArray(b?.messages) || b.messages.length === 0) {
        throw new Error("Missing 'messages' — a completed turn carries at least one row.");
      }
      for (const m of b.messages as { role?: unknown; content?: unknown }[]) {
        if (m?.role !== "user" && m?.role !== "assistant" && m?.role !== "tool") {
          throw new Error("message role must be 'user', 'assistant' or 'tool'.");
        }
        if (typeof m.content !== "object" || m.content === null) {
          throw new Error("message content must be an object matching the wire row shape.");
        }
      }
      return b as PersistedTurnBody;
    },
    openapi: {
      summary: "Persist a browser-inferred chat turn",
      description:
        "Atomic durability write for the browser placement (L1): the completed turn's rows are inserted in order with the coupled parent-watermark stamp, inside the caller's ownership scope. Row shapes are exactly those of the orchestrated path — user {text}, assistant {text, tool_calls?, tool_results?}, tool {tool_call_id, tool_name, output}. Absent conversation_uuid creates the conversation with the title derived from the first user message.",
      tags: ["ai"],
      requestSchema: {
        type: "object",
        required: ["messages"],
        properties: {
          conversation_uuid: { type: "string", format: "uuid" },
          messages: { type: "array", items: { type: "object" } },
        },
      },
      responseSchema: { type: "object", properties: { conversation_uuid: { type: "string", format: "uuid" } } },
    },
    handler: async (ctx) => {
      const { res, user } = ctx;
      const body = ctx.body as PersistedTurnBody;
      const userUuid = user!.id;

      const rateLimit = await checkRateLimit(userUuid);
      if (!rateLimit.allowed) {
        res.writeHead(429, { "Content-Type": "application/json", "Retry-After": String(rateLimit.retryAfter ?? 60) });
        res.end(extJsonStringify({
          type: "https://primebrick.io/errors/rate-limited",
          title: "Rate Limited",
          status: 429,
          detail: "Too many AI chat requests. Please try again later.",
          retry_after: rateLimit.retryAfter ?? 60,
        }));
        return;
      }

      let conversationUuid = body.conversation_uuid;
      if (!conversationUuid) {
        const firstUser = body.messages.find((m) => m.role === "user");
        const firstText = typeof firstUser?.content?.text === "string" ? firstUser.content.text : "";
        const title = firstText.slice(0, 80) + (firstText.length > 80 ? "…" : "");
        const conv = await conversations.createConversation({ actor: userUuid, title: title || "conversation" });
        conversationUuid = conv.uuid;
      } else {
        const conv = await conversations.getConversation(conversationUuid, userUuid);
        if (!conv) {
          sendError(res, 404, "Not Found", "Conversation not found or does not belong to this user.");
          return;
        }
      }

      for (const m of body.messages) {
        await conversations.insertMessage({
          conversation_uuid: conversationUuid,
          role: m.role,
          content: m.content,
          tokens_in: m.tokens_in ?? 0,
          tokens_out: m.tokens_out ?? 0,
          actor: userUuid,
        });
      }
      return { conversation_uuid: conversationUuid };
    },
  },

  {
    method: "POST",
    path: "/api/v1/ai/feedback",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    body: (raw) => {
      const b = raw as { message_uuid?: unknown; rating?: unknown };
      if (!b?.message_uuid) throw new Error("Missing 'message_uuid' field.");
      if (b.rating !== "up" && b.rating !== "down") throw new Error("'rating' must be 'up' or 'down'.");
      return b as { message_uuid: string; conversation_uuid?: string; rating: "up" | "down"; comment?: string };
    },
    openapi: { summary: "Submit message feedback", tags: ["ai", "feedback"], requestSchema: { type: "object", required: ["message_uuid", "rating"], properties: { message_uuid: { type: "string", format: "uuid" }, rating: { type: "string", enum: ["up", "down"] }, comment: { type: "string" } } } },
    handler: async ({ user, body, res }) => {
      const b = body as { message_uuid: string; conversation_uuid?: string; rating: "up" | "down"; comment?: string };
      const fbRow = await feedback.insertFeedback({
        message_uuid: b.message_uuid,
        conversation_uuid: b.conversation_uuid,
        actor: user!.id,
        rating: b.rating,
        comment: b.comment,
      });
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(extJsonStringify(fbRow));
    },
  },

  {
    method: "GET",
    path: "/api/v1/ai/feedback",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    openapi: { summary: "List feedback + stats", tags: ["ai", "feedback"] },
    handler: async ({ user }) => {
      const [items, stats] = await Promise.all([
        feedback.listFeedbackByUser(user!.id),
        feedback.getFeedbackStats(),
      ]);
      return { feedback: items, stats };
    },
  },

  {
    method: "GET",
    path: "/api/v1/ai/telemetry",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_ADMIN],
    openapi: { summary: "AI telemetry stats (admin)", tags: ["ai", "telemetry"] },
    handler: async () => {
      const [stats, recent] = await Promise.all([
        telemetry.getTelemetryStats(),
        telemetry.listRecentTelemetry(50),
      ]);
      return { stats, recent };
    },
  },

  {
    method: "POST",
    path: "/api/v1/ai/embed",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_USER],
    body: (raw) => {
      const b = raw as { text?: unknown };
      if (!b?.text || typeof b.text !== "string") throw new Error("Missing 'text' field in request body.");
      return b as { text: string; kind?: string };
    },
    openapi: {
      summary: "Embed query text", tags: ["ai", "embeddings"],
      description: "Server-side embedding for BE docs/search. kind=\"query\" uses the instruct query prefix; anything else embeds as a passage.",
      requestSchema: { type: "object", required: ["text"], properties: { text: { type: "string" }, kind: { type: "string", enum: ["query", "passage"] } } },
      responseSchema: { type: "object", properties: { embedding: { type: "array", items: { type: "number" } }, model: { type: "string" }, dim: { type: "integer" } } },
    },
    handler: async ({ body, res }) => {
      const b = body as { text: string; kind?: string };
      try {
        const provider = await getEmbeddingProvider();
        // kind="query" uses the instruct-style query prefix (asymmetric
        // retrieval); anything else is embedded as a passage.
        const embedding = b.kind === "query" ? await provider.embedQuery(b.text) : await provider.embed(b.text);
        return { embedding, model: provider.name, dim: provider.dimension };
      } catch (err) {
        sendError(res, 500, "Embedding Failed", err instanceof Error ? err.message : String(err));
      }
    },
  },

  {
    method: "GET",
    path: "/api/v1/ai/docs/index-status",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_ADMIN],
    openapi: {
      summary: "Docs KB indexing status (admin)",
      description:
        "Per-repo doc/chunk counts, missing-embedding coverage, source-vs-index drift per service pack, and recent docs_ingest_log history. ?probe=1 also runs the canonical search probes (slower — embeds queries).",
      tags: ["ai", "embeddings"],
    },
    handler: async ({ query }) =>
      getDocsIndexStatus({ probe: query.get("probe") === "1" }),
  },
  {
    method: "POST",
    path: "/api/v1/ai/reindex",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_ADMIN],
    openapi: {
      summary: "Trigger documentation re-index (admin)",
      description:
        "Body: { mode?: 'packs'|'fs', repo?: string }. Default 'packs' — re-pulls every live service's docs pack and re-ingests incrementally (repo narrows to one pack). 'fs' is the dev-only filesystem fallback, gated by docs_fs_pipeline=true.",
      tags: ["ai", "embeddings"],
    },
    handler: async ({ body, res }) => {
      const b = (body ?? {}) as { mode?: string; repo?: string };
      if ((b.mode ?? "packs") === "packs") {
        return { results: await reindexer.reindexDocsPacks({ repo: b.repo, trigger: "manual" }) };
      }
      // FS pipeline is the dev fallback — production KB comes from docs packs.
      if (aiConfig("docs_fs_pipeline") !== "true") {
        sendError(res, 400, "Reindex Disabled", "The filesystem pipeline is disabled — documentation is ingested via service docs packs. Set docs_fs_pipeline=true to use this dev fallback.");
        return;
      }
      const docsPath = aiConfig("docs_path") ?? join(process.cwd(), "..", "..", "primebrick-v3-docs", "pages");
      try {
        return await runEmbeddingPipeline(docsPath);
      } catch (err) {
        const mapped = mapDalError(err, "/api/v1/actions/reindex");
        if (mapped) {
          res.writeHead(mapped.status, { "Content-Type": "application/json" });
          res.end(extJsonStringify(mapped.body));
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        sendError(res, 500, "Reindex Failed", message);
      }
    },
  },
];


