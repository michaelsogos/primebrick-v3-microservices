/**
 * Service route surface — makeServiceRoutes derives BOTH the request
 * routers and /api/v1/openapi.json from ONE declaration:
 *
 *   - entities → makeEntityRouter + entityCrudSpec
 *   - rpc      → makeRpcRouter + rpcSpec
 *
 * Importing this module is side-effect free (services are lazy).
 */

import {
  makeServiceRoutes,
  detectPackageIdentity,
} from "@primebrick/sdk";
import { OWNED_SCHEMAS } from "./db/dal.js";
import { storageEntityDecls } from "./controllers/http/entities-route.js";
import { configEntryRoutes } from "./controllers/http/config-route.js";
import { bytepathActionRoutes } from "./controllers/http/actions-route.js";
import { credentialActionRoutes } from "./controllers/http/credentials-route.js";
import { s3SurfaceRoutes } from "./controllers/http/s3-route.js";
import { moduleAssetsRoutes } from "./controllers/http/module-assets-route.js";
import { vaultWriteRoutes } from "./controllers/http/vault-write-route.js";

export const storageRouteHandler = makeServiceRoutes({
  schemas: OWNED_SCHEMAS,
  info: {
    title: "Storage Catalog",
    version: detectPackageIdentity().version ?? "0.0.0",
    description:
      "Primebrick integrated object storage — S3-compatible, scan-gated, tenant-aligned (arch-object-storage T3)",
  },
  serverUrl: "http://localhost:3009",
  tags: [
    { name: "config_entries", description: "Module configuration key-value entries" },
    ...storageEntityDecls.map((d) => ({ name: d.spec?.tag ?? d.entityName, description: d.spec?.label ?? d.entityName })),
  ],
  entities: storageEntityDecls,
  rpc: [configEntryRoutes, bytepathActionRoutes, credentialActionRoutes, s3SurfaceRoutes, moduleAssetsRoutes, vaultWriteRoutes],
});
