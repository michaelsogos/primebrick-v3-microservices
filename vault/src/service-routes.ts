/**
 * Service route surface — makeServiceRoutes derives BOTH the request
 * routers and /api/v1/openapi.json from ONE declaration.
 *
 * The vault exposes NO entity CRUD (evidence-based deviation, ledgered):
 * isolation is query-level ownership enforced inside the actions — the
 * generic entity surface would be unenforced surface area on secrets.
 */

import {
  makeServiceRoutes,
  detectPackageIdentity,
} from "@primebrick/sdk";
import { OWNED_SCHEMAS } from "./db/dal.js";
import { configEntryRoutes } from "./controllers/http/config-route.js";
import { vaultActionRoutes } from "./controllers/http/vault-actions-route.js";
import { moduleAssetsRoutes } from "./controllers/http/module-assets-route.js";

export const vaultRouteHandler = makeServiceRoutes({
  schemas: OWNED_SCHEMAS,
  info: {
    title: "Vault Catalog",
    version: detectPackageIdentity().version ?? "0.0.0",
    description:
      "Primebrick zero-knowledge user vault — personal + organization secret spaces; server stores and serves opaque ciphertext only, never plaintext, never key material in open form",
  },
  serverUrl: "http://localhost:3010",
  tags: [
    { name: "vault", description: "zero-knowledge vault actions — owner-scoped, opaque-material only" },
    { name: "config_entries", description: "Module configuration key-value entries" },
  ],
  entities: [],
  rpc: [vaultActionRoutes, configEntryRoutes, moduleAssetsRoutes],
});
