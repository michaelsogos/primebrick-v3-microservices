/**
 * collaboration factory routes — Express-expulsion conversion of
 * collaboration.router.ts (arch-dynamic-port-fabric R.26, user directive
 * "usa più possibile la arch"). Behavior preservation contract:
 *
 *  - POST/GET presence and the SSE events stream serve the SAME payloads
 *    through the SAME domain service — only the carrier changed.
 *  - rbacHandler([AUTHENTICATED_USER]) collapses into the factory's own
 *    auth:"user" + permissions enforcement — same user resolution
 *    (verifyHttpRequest), same 401/403 RFC7807 shapes.
 *  - validateBody collapses into the factory body validator — zod errors
 *    emerge through the same validation pipeline.
 *  - The SSE endpoint declares streaming:"sse" — the governed kind carries
 *    the Accept guard for free (406 before any work when the client cannot
 *    consume events) and hands the handler the lazy writer.
 */

import { Permission, type RpcRoute } from "@primebrick/sdk";
import { PresenceSignalSchema } from "../../modules/collaboration/dto.js";
import { collaborationService } from "../../modules/collaboration/collaboration.service.js";
import { collaborationBusRegistry } from "../../modules/collaboration/collaboration-bus-registry.js";
import { sendJson } from "../../http/sdk-route-adapter.js";

const KEEPALIVE_MS = 45_000;
const PRESENCE_READ = [Permission.AUTHENTICATED_USER] as const;

export const collaborationRoutes: RpcRoute[] = [
  {
    method: "POST",
    path: "/api/v1/entities/:entity/:uuid/presence",
    auth: "user",
    permissions: PRESENCE_READ,
    body: (raw) => PresenceSignalSchema.parse(raw),
    handler: async ({ res, params, body, user }) => {
      await collaborationService.handleSignal(String(params.entity), String(params.uuid), user!, body as never);
      res.writeHead(204);
      res.end();
    },
  },
  {
    method: "GET",
    path: "/api/v1/entities/:entity/:uuid/presence",
    auth: "user",
    permissions: PRESENCE_READ,
    handler: async ({ res, params }) => {
      const snapshot = await collaborationService.getSnapshot(String(params.entity), String(params.uuid));
      sendJson(res, snapshot);
    },
  },
  {
    method: "GET",
    path: "/api/v1/entities/:entity/:uuid/presence/events",
    auth: "user",
    permissions: PRESENCE_READ,
    streaming: "sse",
    handler: async ({ params, query, user, sse, req }) => {
      const entity = String(params.entity);
      const uuid = String(params.uuid);
      if (!sse) throw new Error("streaming route without sse writer — factory contract violated");

      // 1. Acquire per-entity bus (creates + bridges NATS on first client)
      const bus = await collaborationBusRegistry.acquire(entity, uuid);

      // 2. Send initial snapshot with current state
      try {
        const snapshot = await collaborationService.getSnapshot(entity, uuid);
        sse.send({
          id: `snapshot:${entity}:${uuid}:${Date.now()}`,
          event: "snapshot",
          data: snapshot,
        });
      } catch {
        // DB/Redis might be unavailable — send error event but keep stream open
        sse.send({
          id: `error:${Date.now()}`,
          event: "error",
          data: { type: "internal", message: "Failed to load initial snapshot" },
        });
      }

      // 3. Subscribe to the per-entity bus — exclude echoes of THIS TAB's
      //    session only. Another tab of the same user is a different session
      //    and MUST be echoed (same-user multi-tab awareness).
      const connSession = query.get("session_id") ?? undefined;
      const sub = bus.subscribe((ev) => {
        const data = ev.data as Record<string, unknown> | null;
        if (ev.event === "presence-update" && connSession && data?.session_id === connSession) return;
        sse.send(ev);
      });

      // 4. Keep-alive every 45s (comment line, not an event) — doubles as the
      //    liveness tick: refresh THIS session's presence TTL server-side.
      const keepAlive = setInterval(() => {
        sse.comment("keep-alive");
        void collaborationService.refreshPresence(entity, uuid, user!.id, connSession);
      }, KEEPALIVE_MS);

      // 5. Cleanup on client disconnect
      req.on("close", () => {
        sub.unsubscribe();
        clearInterval(keepAlive);
        sse.close();
        collaborationBusRegistry.release(entity, uuid);
      });
    },
  },
];
