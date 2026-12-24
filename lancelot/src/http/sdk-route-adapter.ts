/**
 * SDK route adapter — the ONE sanctioned bridge between the SDK closed-set
 * route factories (`makeRpcRouter` / `composeRouteHandlers`) and the BE's
 * Express carrier (DN1, security-auth-bruteforce-hardening plan).
 *
 * Mount discipline (index.ts): AFTER cors, BEFORE `extJsonBodyParser` —
 * the factory chain reads the raw body itself; a pre-consumed stream would
 * starve it. Non-matching requests pass through untouched (`next()`), so
 * the not-yet-migrated legacy surface keeps working during the slice
 * progression. Wrong-method on a factory path is answered 405 by the
 * factory itself (amended contract 7, user-ratified 2026-12-08).
 *
 * GATEWAY-mode shield preservation: the legacy `rbacHandler` applied the
 * client-shield public-secret check even to PUBLIC routes when
 * `auth_mode = GATEWAY` (rbac.middleware.ts step 1). The BE is STANDALONE
 * by doctrine, so the branch is dead in practice — but dropping a security
 * check silently is never acceptable, so the adapter replicates it exactly:
 * the check fires only when the request method+path matches a migrated
 * route declaration (unmatched paths keep the legacy fall-through
 * semantics byte-for-byte) and only in GATEWAY mode.
 */

import type { Express, Request, Response, NextFunction } from "express";
import type { ServerResponse } from "node:http";
import {
  getAuthConfig,
  AuthMode,
  extJsonStringify,
  type RouteHandler,
  type RpcRoute,
} from "@primebrick/sdk";
import { UnauthorizedError } from "./api-errors.js";

/** Minimal `:param` matcher over the static factory route patterns. */
function patternToRegex(pattern: string): RegExp {
  const escaped = pattern
    .split("/")
    .map((seg) => {
      if (seg.startsWith(":")) return "[^/]+";
      return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  return new RegExp(`^${escaped}$`);
}

interface CompiledRoute {
  method: string;
  regex: RegExp;
}

function compileRoutes(routes: readonly Pick<RpcRoute, "method" | "path">[]): CompiledRoute[] {
  return routes.map((r) => ({ method: r.method, regex: patternToRegex(r.path) }));
}

/**
 * Serialize JSON exactly the way Express `res.json()` did pre-migration:
 * `application/json; charset=utf-8` content-type. Body bytes are produced
 * by the canonical ext-json codec (a superset of JSON — identical output
 * for plain JSON payloads).
 */
export function sendJson(res: ServerResponse, payload: unknown, status = 200): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(extJsonStringify(payload));
}

/**
 * Mount a factory-produced RouteHandler on the Express app.
 *
 * @param app      the Express carrier
 * @param handler  the branded factory handler (or composed chain)
 * @param routes   the static route declarations behind the handler — used
 *                 exclusively for the GATEWAY-shield match decision, never
 *                 for dispatch (the factory owns dispatch)
 */
export function mountFactoryRoutes(
  app: Express,
  handler: RouteHandler,
  routes: readonly Pick<RpcRoute, "method" | "path">[],
): void {
  const compiled = compileRoutes(routes);
  app.use((req: Request, res: Response, next: NextFunction) => {
    // GATEWAY-mode shield preservation — see file header. Dead-in-practice
    // (BE is STANDALONE by doctrine) but replicated exactly, scoped to
    // migrated method+path matches only.
    const matched = compiled.some((c) => c.method === req.method && c.regex.test(req.path));
    if (matched) {
      try {
        const cfg = getAuthConfig() as {
          mode?: AuthMode;
          gateway?: { public_secret?: string; public_secret_header_name?: string };
        };
        if (cfg?.mode === AuthMode.GATEWAY) {
          const headerName = cfg.gateway?.public_secret_header_name;
          const expected = cfg.gateway?.public_secret;
          const provided = headerName ? req.headers[headerName] : undefined;
          if (typeof provided !== "string" || provided !== expected) {
            next(
              new UnauthorizedError("Client-shield authentication failed", {
                internal_code: "AUTH_CLIENT_SHIELD_SECRET_INVALID",
              }),
            );
            return;
          }
        }
      } catch {
        // auth config not loaded yet — same fail-open-then-deny downstream
        // behavior the legacy chain had (rbac never blocked on loader errors
        // of its own; the shield check simply did not apply pre-load).
      }
    }

    const url = new URL(req.originalUrl, `http://${req.headers.host ?? "localhost"}`);
    void handler(req, res, url)
      .then((handled) => {
        if (!handled) next();
      })
      .catch(next);
  });
}
