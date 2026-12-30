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
  KmsAuthConfigPort,
} from "./adapters/index.js";
import { kmsRouteHandler } from "./service-routes.js";
import { KMS_EVENTS } from "./events-declaration.js";
import { bootKmsRuntime } from "./services/kms-runtime.js";
import { bootEnrollmentChannel } from "./services/enrollment-verifier.js";

async function main(): Promise<void> {
  await createMicroservice({
    serviceName: "galahad",
    // Owned schemas — service identity as code (db/dal.ts OWNED_SCHEMAS).
    schemas: OWNED_SCHEMAS,
    serviceDisplayName: "Key Management Service",
    serviceDescription:
      "Memory-mesh key custody — root genesis, anchor ceremony and FLE custody probes",
    icon: "key-round",
    iconType: "icon",

    // Root level — system module: route prefix /system/kms.
    partOf: "system",

    // Emitted-event vocabulary — mesh pull-triggers (never key material).
    events: KMS_EVENTS,

    // Closed-set env contract (DATABASE_URL only) is enforced by
    // assertDbEnv() inside createMicroservice.
    envSchema: {},

    initDal,
    dalClose: async () => { await getDal().close(); },
    // standards-exempt: getPool — createMicroservice fabric key wiring reads vault material via direct DAL (sanctioned seam)
    dalPool: () => getDal().getPool(),
    dbBanner: () => pgServerBanner(getDal(), process.env.DATABASE_URL!),

    // Step 2.5 — own-schema migrations BEFORE ConfigLoader/registration.
    // Mode lives in galahad.config_entries (key db_migration.mode).
    // Trust: dev-signed manifests are accepted only outside production.
    dbPatches: {
      engine: dalMigrations,
      // standards-exempt: getPool — dbPatches migration engine needs the raw pool (sanctioned seam)
      pool: () => getDal().getPool(),
      patchesDir: join(process.cwd(), "db-meta", "patches"),
      entityRegistry: [...ENTITY_REGISTRY],
      // dev-posture escape hatch — reference pattern herald/chancellor
      // (fleet-wide docker-dev wave): the dev-stack docker entry declares
      // PRIMEBRICK_MIGRATION_TRUST=dev explicitly; absence keeps the safe
      // release-only default under production. Boot-construction env —
      // trust is needed before the db can be read at all.
      allowedTrust:
        process.env.NODE_ENV === "production" && process.env.PRIMEBRICK_MIGRATION_TRUST !== "dev"
          ? ["release"]
          : ["dev", "release"],
    },

    // Shared system jobs — no maintained surfaces in M2, mounted for
    // uniformity with the platform job shape.
    partitionMaintenance: dalMigrations.makePartitionMaintenanceJob(ENTITY_REGISTRY),
    sequenceRevive: dalMigrations.makeSequenceReviveJob(),

    configRepositoryAdapter: () => new ConfigRepositoryAdapter(),
    authConfigPort: (configLoader) => new KmsAuthConfigPort(configLoader),
    apiKeyPort: () =>
      new CachingApiKeyPort(new NatsApiKeyPort(3000), () => getSdkCachePort()),
    healthCheckPort: () => new HealthCheckAdapter(getDal()),

    routeHandler: kmsRouteHandler,
    endpoints: {},

    onReady: async () => {
      // Boot the custody runtime: adopt-or-genesis against the Redis
      // rendezvous + PG anchor probe, then the ceremony machine over real
      // ports. Fail-loud — a KMS without its mesh is no KMS at all.
      await bootKmsRuntime();
      // Wave-3 module certification: the plaintext enrollment channel on
      // the governed `service.enroll` seam. Additive-only — nothing in the
      // brick boot path depends on it yet (gates arrive in waves 4/5).
      await bootEnrollmentChannel();
    },
  });
}

main().catch((err) => {
  logger.error("fatal", { tags: ["kms"], error: err });
  process.exit(1);
});
