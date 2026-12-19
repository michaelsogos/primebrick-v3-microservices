import "dotenv/config";
import "reflect-metadata";
import { join } from "node:path";
import {
  createMicroservice,
  logger,
  pgServerBanner,
  CachingApiKeyPort,
  NatsApiKeyPort,
  getSdkCachePort,
} from "@primebrick/sdk";
import * as dalMigrations from "@primebrick/dal-pg";
import { initDal, getDal, OWNED_SCHEMAS } from "./db/dal.js";
import { ENTITY_REGISTRY } from "./domain/entities/registry.js";
import {
  ConfigRepositoryAdapter,
  HealthCheckAdapter,
  VaultAuthConfigPort,
} from "./adapters/index.js";
import { vaultRouteHandler } from "./service-routes.js";
import { VAULT_NAV } from "./nav-declaration.js";
import { VAULT_EVENTS } from "./events-declaration.js";

async function main(): Promise<void> {

  await createMicroservice({
    serviceName: "vault",
    // Owned schemas — service identity as code (db/dal.ts OWNED_SCHEMAS).
    schemas: OWNED_SCHEMAS,
    serviceDisplayName: "Vault",
    serviceDescription:
      "Zero-knowledge user vault — personal and organization secret spaces; the server stores and serves opaque ciphertext only",
    icon: "package",
    iconType: "icon",

    // User product surface — route prefix /vault, access namespace access.vault.
    partOf: "vault",
    nav: VAULT_NAV,

    // Emitted-event vocabulary (empty on the template) — declare your
    // subjects in events-declaration.ts.
    events: VAULT_EVENTS,

    // Closed-set env contract (DATABASE_URL only) is enforced by
    // assertDbEnv() inside createMicroservice — envSchema has
    // no keys left to declare.
    envSchema: {},

    initDal,
    dalClose: async () => { await getDal().close(); },
    // standards-exempt: getPool — createMicroservice fabric key wiring reads vault material via direct DAL (sanctioned seam)
    dalPool: () => getDal().getPool(),
    dbBanner: () => pgServerBanner(getDal(), process.env.DATABASE_URL!),

    // Step 2.5 — own-schema migrations BEFORE ConfigLoader/registration.
    // Mode lives in vault.config_entries (key db_migration.mode).
    // Trust: dev-signed manifests are accepted only outside production.
    dbPatches: {
      engine: dalMigrations,
      // standards-exempt: getPool — dbPatches migration engine needs the raw pool (sanctioned seam)
      pool: () => getDal().getPool(),
      patchesDir: join(process.cwd(), "db-meta", "patches"),
      entityRegistry: [...ENTITY_REGISTRY],
      allowedTrust:
        process.env.NODE_ENV === "production" ? ["release"] : ["dev", "release"],
    },

    // Shared system job — the SDK mounts `vault.partition_maintenance`
    // and materializes its trigger only when the registry carries a
    // maintained surface (@Partition / @AuditTrail / @Retention).
    partitionMaintenance: dalMigrations.makePartitionMaintenanceJob(ENTITY_REGISTRY),
    sequenceRevive: dalMigrations.makeSequenceReviveJob(),

    configRepositoryAdapter: () => new ConfigRepositoryAdapter(),
    authConfigPort: (configLoader) => new VaultAuthConfigPort(configLoader),
    apiKeyPort: () =>
      new CachingApiKeyPort(new NatsApiKeyPort(3000), () => getSdkCachePort()),
    healthCheckPort: () => new HealthCheckAdapter(getDal()),

    routeHandler: vaultRouteHandler,
    endpoints: {},

    onReady: async () => {
      // Wire NATS subscribers (controllers/nats-sub/), config holders and
      // cron jobs here — see emailsender/job-handler for the patterns.
    },
  });
}

main().catch((err) => {
  logger.error("fatal", { tags: ["vault"], error: err });
  process.exit(1);
});
