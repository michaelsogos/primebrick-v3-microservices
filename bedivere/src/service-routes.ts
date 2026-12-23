/**
 * Service route surface — `makeServiceRoutes` derives BOTH the request
 * routers and `/api/v1/openapi.json` from ONE declaration:
 *
 *   - entities → makeEntityRouter + entityCrudSpec (ops derived from the
 *     declared `permissions`/`meta`/`schemas` — never restated)
 *   - rpc      → makeRpcRouter + rpcSpec (route `openapi` metadata)
 *
 * `bedivereRouteHandler.spec` carries the built spec — a route that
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
import { configEntryRoutes } from "./controllers/http/config-route.js";

export const bedivereRouteHandler = makeServiceRoutes({
  schemas: OWNED_SCHEMAS,
  info: {
    title: "Bedivere Security Catalog",
    version: detectPackageIdentity().version ?? "0.0.0",
    description:
      "Bedivere security service — anomaly custody, detection alerting, breach-response support. Ships config_entry surface at birth; domain entities land with the detection increments",
  },
  serverUrl: "http://localhost:3011",
  tags: [
    { name: "config_entries", description: "Module configuration key-value entries" },
  ],
  entities: [],
  rpc: [configEntryRoutes],
});
