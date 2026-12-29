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
  BlaiseAuthConfigPort,
} from "./adapters/index.js";
import { blaiseRouteHandler } from "./service-routes.js";
import { BLAISE_NAV } from "./nav-declaration.js";
import { BLAISE_EVENTS } from "./events-declaration.js";
import { makeAvalonFileClient } from "./services/avalon-file-client.js";
import { BlaiseConfigService } from "./services/blaise-config.js";
import { TemplateSyncService } from "./services/template-sync.js";
import { GenerationWorkerService } from "./services/generation-worker.js";
import { RegistryFederationAssembler } from "./services/registry-federation-assembler.js";
import { DeliveryNotifier } from "./services/delivery-notifier.js";
import { subscribeToGenerateDocument } from "./controllers/nats-sub/generate-document.js";
import { actorSession } from "./db/entity-repo.js";
import { runWithSession } from "@primebrick/sdk";

async function main(): Promise<void> {

  await createMicroservice({
    serviceName: "blaise",
    // Owned schemas — service identity as code (db/dal.ts OWNED_SCHEMAS).
    schemas: OWNED_SCHEMAS,
    serviceDisplayName: "Blaise",
    labelKey: "blaise.module.name",
    serviceDescription:
      "Document rendering brick — template registry, persistent generation queue, user-visible generation log",
    icon: "file-text",
    iconType: "icon",

    // Root level — SELF-ROOTED product module: route prefix /blaise.
    // The platform constraint is one-root-per-module (enrollment rejects
    // multi-root membership: "roots are fused, never multi-rooted") and the
    // personal generation-requests surface is ratified OUTSIDE the admin
    // area — the avalon/crm precedent shape: a product module owning its
    // root, personal and governance leaves in one tree, per-leaf grants.
    partOf: "blaise",

    // Nav seed — entity derivation fills leaves/routes from the SAME
    // entity declarations that serve the CRUD (never restated).
    nav: BLAISE_NAV,

    // Emitted-event vocabulary (empty on the template) — declare your
    // subjects in events-declaration.ts.
    events: BLAISE_EVENTS,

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
    // Mode lives in blaise.config_entries (key db_migration.mode).
    // Trust: dev-signed manifests are accepted only outside production.
    dbPatches: {
      engine: dalMigrations,
      // standards-exempt: getPool — dbPatches migration engine needs the raw pool (sanctioned seam)
      pool: () => getDal().getPool(),
      patchesDir: join(process.cwd(), "db-meta", "patches"),
      entityRegistry: [...ENTITY_REGISTRY],
      // Container is production-shaped (NODE_ENV=production) yet migrates
      // the shared DEV database whose patches are dev-signed. The dev-stack
      // docker entry declares the dev posture explicitly via
      // PRIMEBRICK_MIGRATION_TRUST=dev; absence keeps the safe release-only
      // default under production. Boot-construction env — same class as
      // DATABASE_URL, unreadable from config_entries by construction (trust
      // is needed before the db can be read at all). Pattern: chancellor.
      allowedTrust:
        process.env.NODE_ENV === "production" && process.env.PRIMEBRICK_MIGRATION_TRUST !== "dev"
          ? ["release"]
          : ["dev", "release"],
    },

    // Shared system job — the SDK mounts `blaise.partition_maintenance`
    // and materializes its trigger only when the registry carries a
    // maintained surface (@Partition / @AuditTrail / @Retention).
    partitionMaintenance: dalMigrations.makePartitionMaintenanceJob(ENTITY_REGISTRY),
    sequenceRevive: dalMigrations.makeSequenceReviveJob(),

    configRepositoryAdapter: () => new ConfigRepositoryAdapter(),
    authConfigPort: (configLoader) => new BlaiseAuthConfigPort(configLoader),
    apiKeyPort: () =>
      new CachingApiKeyPort(new NatsApiKeyPort(3000), () => getSdkCachePort()),
    healthCheckPort: () => new HealthCheckAdapter(getDal()),

    routeHandler: blaiseRouteHandler,
    endpoints: {},

    onReady: async () => {
      // Boot order is the ratified flow: createMicroservice ran REGISTER
      // first (step 7 of the factory), so the brick EXISTS in the mesh when
      // the template deposit runs here (step 10). Synchronous per ratifica —
      // a renderer without its templates is a broken brick: deposit failure
      // fails the boot visibly, never degrades silently.
      await runWithSession(actorSession("system:blaise"), async () => {
        const config = new BlaiseConfigService();
        const avalonBaseUrl = await config.configValue("avalon_base_url");
        if (!avalonBaseUrl) {
          throw new Error("avalon_base_url missing in blaise.config_entries — the brick cannot reach its own drive without the peer endpoint");
        }
        const files = makeAvalonFileClient(avalonBaseUrl);
        const templateSync = new TemplateSyncService(files);
        const deposited = await templateSync.depositAtBoot();
        logger.info(`template boot deposit complete: ${deposited} artifact(s) uploaded`, { tags: ["blaise-boot"] });

        const worker = new GenerationWorkerService(files, new DeliveryNotifier(config), new RegistryFederationAssembler(config));
        await subscribeToGenerateDocument((request, actorId) =>
          worker.accept(request.template_code, request.payload, request.requester_user_uuid ?? null, actorId, request.generation_uuid),
        );
        // Sweeper cadence — the backstop for retries and anything the
        // kick-on-accept missed (restart mid-flight, requeued rows). Work is
        // rows, never memory: the interval is an accelerator, not correctness.
        setInterval(() => {
          void worker.sweep().catch(() => {});
        }, 30_000);
        await worker.sweep();
      });
    },
  });
}

main().catch((err) => {
  logger.error("fatal", { tags: ["blaise"], error: err });
  process.exit(1);
});
