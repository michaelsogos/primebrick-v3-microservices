import "dotenv/config";
import "reflect-metadata";
import { join } from "node:path";
import { peekVaultSecrets,
  createMicroservice,
  logger,
  pgServerBanner,
  CachingApiKeyPort,
  NatsApiKeyPort,
  getSdkCachePort,
  NatsClient,
} from "@primebrick/sdk";
import * as dalMigrations from "@primebrick/dal-pg";
import { initDal, getDal, OWNED_SCHEMAS, syncStorageMesh , wireStorageRotationSweep} from "./db/dal.js";
import { ENTITY_REGISTRY } from "./domain/entities/registry.js";
import {
  ConfigRepositoryAdapter,
  HealthCheckAdapter,
  StorageAuthConfigPort,
} from "./adapters/index.js";
import { storageRouteHandler } from "./service-routes.js";
import { STORAGE_EVENTS } from "./events-declaration.js";
import { STORAGE_NAV } from "./nav-declaration.js";
import { provisionPhysicalBuckets } from "./services/bucket-provisioning.js";

async function main(): Promise<void> {

  await createMicroservice({
    serviceName: "storage",
    // Owned schemas — service identity as code (db/dal.ts OWNED_SCHEMAS).
    schemas: OWNED_SCHEMAS,
    // Vault custody (arch-vault-kms M10 V1): the seaweedfs operational
    // family migrates out of config_entries at first boot — the credential
    // is one physical unit (endpoint+access+secret), it travels together
    // (user-ratified D2 2026-12-17). filer_endpoint stays in config: zero
    // consumers today, object-storage lane owns its future.
    vaultSecrets: [
      { key: "seaweedfs_s3_endpoint", required: true },
      { key: "seaweedfs_access_key", required: true },
      { key: "seaweedfs_secret_key", required: true },
    ],
    serviceDisplayName: "Storage Service",
    serviceDescription:
      "Primebrick integrated object storage — S3-compatible, scan-gated, tenant-aligned (arch-object-storage T3)",
    icon: "package",
    iconType: "icon",

    // Root level — system module: route prefix /system/storage.
    partOf: "system",

    // Module self-declaration — persisted in service_registry.endpoints.nav.
    // S4.2: host-rendered admin governance surfaces only (list/create/detail).
    nav: STORAGE_NAV,
    events: STORAGE_EVENTS,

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
    // Mode lives in storage.config_entries (key db_migration.mode).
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

    // Shared system job — the SDK mounts `storage.partition_maintenance`
    // and materializes its trigger only when the registry carries a
    // maintained surface (@Partition / @AuditTrail / @Retention).
    partitionMaintenance: dalMigrations.makePartitionMaintenanceJob(ENTITY_REGISTRY),
    sequenceRevive: dalMigrations.makeSequenceReviveJob(),

    configRepositoryAdapter: () => new ConfigRepositoryAdapter(),
    authConfigPort: (configLoader) => new StorageAuthConfigPort(configLoader),
    apiKeyPort: () =>
      new CachingApiKeyPort(new NatsApiKeyPort(3000), () => getSdkCachePort()),
    healthCheckPort: () => new HealthCheckAdapter(getDal()),

    routeHandler: storageRouteHandler,
    endpoints: {},

    onReady: async (ctx) => {
      // FLE mesh boot sync (CRM precedent) — after the factory boot wired the
      // Redis cache; secured writes fail closed until a sync succeeds.
      await syncStorageMesh();
      // piece-10 fork-C rotation sweep wiring — boot self-heal + event liveness
      await wireStorageRotationSweep();
      // Boot-time physical bucket provisioning — fixed shape-A buckets from the
      // T3 contract. Idempotent; failure is fatal-ish: log and rethrow so the
      // boot surfaces the object store being unreachable instead of serving a
      // storage plane that cannot store bytes.
      // vault-first (arch-vault-kms M10): custody post-migration, config
      // fallback rides the transition window only.
      const vault = peekVaultSecrets();
      const endpoint = (vault?.get("seaweedfs_s3_endpoint") ?? ctx.configLoader.get("seaweedfs_s3_endpoint")) as string;
      const accessKey = (vault?.get("seaweedfs_access_key") ?? ctx.configLoader.get("seaweedfs_access_key")) as string;
      const secretKey = (vault?.get("seaweedfs_secret_key") ?? ctx.configLoader.get("seaweedfs_secret_key")) as string;
      const buckets = (ctx.configLoader.get("physical_buckets") as string).split(",").map((b) => b.trim()).filter(Boolean);
      await provisionPhysicalBuckets({ endpoint, accessKey, secretKey, buckets });
      // S4.5 — the scan-job stream is producer-owned: avscan is ephemeral and
      // mostly offline, so the stream must exist before the scanner ever
      // boots or the first publish would drop. Workqueue retention = exact
      // work-item semantics (the message evaporates on first ack).
      await NatsClient.ensureStream("AVSCAN", ["avscan.scan.>"], { retention: "workqueue" });
    },
  });
}

main().catch((err) => {
  logger.error("fatal", { tags: ["storage"], error: err });
  process.exit(1);
});
