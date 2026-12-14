/**
 * Service route surface — `makeServiceRoutes` derives BOTH the request
 * routers and `/api/v1/openapi.json` from ONE declaration.
 *
 * KMS is a thin custody service in M2: it mounts NO domain entity CRUD
 * (ledgered derivation — custody tables are physical infra, never user
 * data; config_entries backing boot config exists but its admin surface
 * is not M2 scope). The RPC action surface is the whole catalog.
 */

import { makeServiceRoutes, detectPackageIdentity } from "@primebrick/sdk";
import { OWNED_SCHEMAS } from "./db/dal.js";
import { kmsActionRoutes } from "./controllers/http/kms-actions-route.js";

export const kmsRouteHandler = makeServiceRoutes({
  schemas: OWNED_SCHEMAS,
  info: {
    title: "KMS Catalog",
    version: detectPackageIdentity().version ?? "0.0.0",
    description:
      "Key management service — memory-mesh custody status, anchor ceremony and custody probes (FLE M2)",
  },
  serverUrl: "http://localhost:3100",
  tags: [
    { name: "kms", description: "Key custody mesh status, anchor ceremony and custody probes" },
  ],
  rpc: [kmsActionRoutes],
});
