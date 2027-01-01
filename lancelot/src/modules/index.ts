/**
 * Module aggregator — single entry point for mounting all feature routers.
 *
 * `src/index.ts` calls `mountModules(app)` once instead of importing each
 * router individually. This keeps `index.ts` focused on process-level concerns
 * (Express bootstrap, CORS, cookies, error handler) and makes the set of
 * mounted modules scannable in one place.
 *
 * Order matters for route shadowing: `authRouter` (which mounts the
 * auth-session / auth-check / users / user-profiles sub-routers) and the
 * entity routers all use full paths (`/api/v1/...`), so registration order is
 * only significant where two routers could match the same path. The order
 * below preserves the previous registration order from `index.ts`.
 */

import type { Express } from "express";

import { organizationsRouter } from "../controllers/http/auth/organizations.router.js";
import { systemRouter } from "../controllers/http/system.router.js";
import { translationsRouter } from "../controllers/http/translations.router.js";
import { authRouter } from "../controllers/http/auth/index.js";
import { proxyRouter } from "../controllers/http/proxy.router.js";
import { collaborationRouter } from "../controllers/http/collaboration.router.js";

export function mountModules(app: Express): void {
  app.use(organizationsRouter());
  app.use(systemRouter());
  // Translations — central CRUD gateway for all translation schemas.
  app.use(translationsRouter());
  // Auth router (public login endpoint + protected user/organization surface).
  app.use(authRouter());
  // Generic microservice proxy (/svc/:serviceCode/* → microservice /api/*).
  app.use(proxyRouter());
  // Collaboration rides the legacy carrier for the ory migration window
  // (cross-lane note 2027-01-01): the factory auth chain is casdoor-shaped —
  // cookie name, OIDC-discovery validation transport and token-claims role
  // sourcing — so `auth:"user"` factory routes 401 every ory browser session.
  // This carrier validates correctly through oryIntrospect; the factory
  // re-mount happens when the SDK chain is ory-complete. Never mount BOTH:
  // the factory carrier matches first in composition order and shadows this.
  app.use(collaborationRouter());
}
