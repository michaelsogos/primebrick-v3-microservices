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
  BedivereAuthConfigPort,
} from "./adapters/index.js";
import { bedivereRouteHandler } from "./service-routes.js";
import { subscribeToAnomalyReports } from "./controllers/nats-sub/anomaly-report.js";
import { subscribeToCustodyDeposits } from "./controllers/nats-sub/custody-deposit.js";
import { subscribeToScanIntake } from "./controllers/nats-sub/scan-intake.js";
import { mountRateLimitMeasurementJob } from "./modules/security/rate-limit-measurement-job.js";
import { mountScanCatalogRefreshJob, runCatalogRefreshSweep } from "./modules/data-protection/scan-catalog-refresh-job.js";
import { BEDIVERE_EVENTS } from "./events-declaration.js";
import { BEDIVERE_NAV } from "./nav-declaration.js";

async function main(): Promise<void> {

  await createMicroservice({
    serviceName: "bedivere",
    // Owned schemas — service identity as code (db/dal.ts OWNED_SCHEMAS).
    schemas: OWNED_SCHEMAS,
    serviceDisplayName: "Bedivere — Security",
    labelKey: "bedivere.module.name",
    serviceDescription:
      "Security detection and anomaly custody — anomaly records, detection alerting, breach-response workflow support",
    icon: "shield-check",
    iconType: "icon",

    // Root level — system module: route prefix /system/bedivere.
    partOf: "system",

    // Module self-declaration — persisted in service_registry.endpoints.nav.
    // P6-M5: bedivere is the conformity home — the conformity page is a
    // module-owned remote surface composing the standard entity APIs.
    nav: BEDIVERE_NAV,

    // Emitted-event vocabulary (empty on the template) — declare your
    // subjects in events-declaration.ts.
    events: BEDIVERE_EVENTS,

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
    // Mode lives in bedivere.config_entries (key db_migration.mode).
    // Trust: dev-signed manifests are accepted only outside production.
    dbPatches: {
      engine: dalMigrations,
      // standards-exempt: getPool — dbPatches migration engine needs the raw pool (sanctioned seam)
      pool: () => getDal().getPool(),
      patchesDir: join(process.cwd(), "db-meta", "patches"),
      entityRegistry: [...ENTITY_REGISTRY],
      allowedTrust:
        process.env.NODE_ENV === "production" && process.env.PRIMEBRICK_MIGRATION_TRUST !== "dev"
          ? ["release"]
          : ["dev", "release"],
    },

    // Shared system job — the SDK mounts `bedivere.partition_maintenance`
    // and materializes its trigger only when the registry carries a
    // maintained surface (@Partition / @AuditTrail / @Retention).
    partitionMaintenance: dalMigrations.makePartitionMaintenanceJob(ENTITY_REGISTRY),
    sequenceRevive: dalMigrations.makeSequenceReviveJob(),

    configRepositoryAdapter: () => new ConfigRepositoryAdapter(),
    authConfigPort: (configLoader) => new BedivereAuthConfigPort(configLoader),
    apiKeyPort: () =>
      new CachingApiKeyPort(new NatsApiKeyPort(3000), () => getSdkCachePort()),
    healthCheckPort: () => new HealthCheckAdapter(getDal()),

    routeHandler: bedivereRouteHandler,
    endpoints: {},

    onReady: async () => {
      // `bedivere.anomaly.report` — the machine door of the anomaly plane:
      // detectors in every service's export chokepoint publish here (never
      // cross-schema writes). Post-NATS by construction — onReady runs
      // after the fabric connection is up.
      await subscribeToAnomalyReports();
      // `bedivere.custody.deposit` — the machine door of the compliance
      // custody plane (P6, ratifiche D1-A/D2-A): blaise publishes after
      // delivering compliance-class generations; bedivere custodies the
      // archive copy in its own protected drive. Post-NATS by construction
      // — onReady runs after the fabric connection is up.
      await subscribeToCustodyDeposits();
      // `bedivere.scan.intake` — the scan engine intake (M-DP.4): every
      // scan trigger on chancellor forwards its entity events here through
      // the jobs trampoline; the engine scans the changed columns per the
      // catalog plan and emits typed anomalies. Post-NATS by construction.
      await subscribeToScanIntake();
      // `bedivere.rate_limit_measurement` — the continuous measurement
      // machinery of the security frame canonico: the system job that scans
      // the shared redis consumption truth, writes the measurement series and
      // produces the recommendation insight rows. Post-NATS by construction —
      // the trigger declaration rides the fabric.
      await mountRateLimitMeasurementJob();
      // scan catalog — the federated privacy census (M-DP.3): an immediate
      // boot pass so the catalog converges without waiting for the first
      // sweep, then the periodic system-job machinery (the user owns the
      // schedule; bricks re-register every 30s so pull-based convergence
      // is complete). Best-effort at boot: a failure here never gates the
      // service — the sweep retries on cadence and the diff self-heals.
      try {
        const bootSummary = await runCatalogRefreshSweep();
        logger.done(
          `scan-catalog boot refresh — ${bootSummary.inserted} inserted, ${bootSummary.resolved} resolved, ` +
            `${bootSummary.rewatched} rewatched, ${bootSummary.retired} retired across ${bootSummary.services_diffed} censused services`,
          { tags: ["data-protection"] },
        );
      } catch (err) {
        logger.warn(
          `scan-catalog boot refresh failed: ${err instanceof Error ? err.message : err} — the periodic sweep retries`,
          { tags: ["data-protection"] },
        );
      }
      await mountScanCatalogRefreshJob();
    },
  });
}

main().catch((err) => {
  logger.error("fatal", { tags: ["bedivere"], error: err });
  process.exit(1);
});
