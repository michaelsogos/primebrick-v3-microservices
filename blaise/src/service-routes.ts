/**
 * Service route surface — `makeServiceRoutes` derives BOTH the request
 * routers and `/api/v1/openapi.json` from ONE declaration:
 *
 *   - entities → makeEntityRouter + entityCrudSpec (ops derived from the
 *     declared `permissions`/`meta`/`schemas` — never restated)
 *   - rpc      → makeRpcRouter + rpcSpec (route `openapi` metadata)
 *
 * `blaiseRouteHandler.spec` carries the built spec — a route that
 * exists but isn't documented (or vice versa) is impossible by
 * construction. Never hand-compose buildOpenApiSpec/entityCrudSpec/
 * makeOpenApiHandler separately. Importing this module is side-effect
 * free (services are lazy).
 */

import {
  makeServiceRoutes,
  detectPackageIdentity,
} from "@primebrick/sdk";
import { OWNED_SCHEMAS } from "./db/dal.js";
import { blaiseEntityDecls } from "./controllers/http/entities-route.js";
import { configEntryRoutes } from "./controllers/http/config-route.js";
import { documentActionRoutes } from "./controllers/http/actions-route.js";

export const blaiseRouteHandler = makeServiceRoutes({
  schemas: OWNED_SCHEMAS,
  info: {
    title: "Blaise Catalog",
    version: detectPackageIdentity().version ?? "0.0.0",
    description:
      "Blaise — document rendering brick: document_template registry, generation_request persistent queue, generation_log user-visible surface",
  },
  serverUrl: "http://localhost:3010",
  tags: [
    { name: "document_templates", description: "Brick-owned document templates — typst sources live in avalon (file doctrine)" },
    { name: "generation_requests", description: "Persistent generation queue — zero-instance safe" },
    { name: "generation_logs", description: "User-visible generation log surface" },
    { name: "config_entries", description: "Module configuration key-value entries" },
  ],
  entities: blaiseEntityDecls,
  rpc: [configEntryRoutes, documentActionRoutes],
});
