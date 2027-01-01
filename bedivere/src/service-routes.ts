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
import { bedivereEntityDecls } from "./controllers/http/entities-route.js";
import { complianceActionRoutes } from "./controllers/http/compliance-actions-route.js";
import { incidentActionRoutes } from "./controllers/http/incident-actions-route.js";
import { conformityEventActionRoutes } from "./controllers/http/conformity-event-actions-route.js";
import { conformityPostureRoutes } from "./controllers/http/conformity-posture-route.js";
import { moduleAssetsRoutes } from "./controllers/http/module-assets-route.js";
import { probeErrorRoutes } from "./controllers/http/probe-error-route.js";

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
    ...bedivereEntityDecls.map((d) => ({ name: d.spec?.tag ?? d.entityName, description: d.spec?.label ?? d.entityName })),
  ],
  entities: bedivereEntityDecls,
  rpc: [configEntryRoutes, complianceActionRoutes, incidentActionRoutes, conformityEventActionRoutes, conformityPostureRoutes, moduleAssetsRoutes, probeErrorRoutes],
});
