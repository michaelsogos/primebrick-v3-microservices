import "dotenv/config";
import "reflect-metadata";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  createMicroservice,
  logger,
  pgServerBanner,
  NatsClient,
  setProcessInterval,
  MESH_RETENTION_CAP_SECS,
} from "@primebrick/sdk";
import * as dalMigrations from "@primebrick/dal-pg";
import { initDal, getDal, OWNED_SCHEMAS } from "./db/dal.js";
import { wireEntityEventEmission } from "@primebrick/sdk";
import { devwatchHealthCheck } from "./devwatch-probe.js";
import { ENTITY_REGISTRY } from "./domain/entities/registry.js";
import { ConfigRepositoryAdapter } from "./adapters/config-repository-adapter.js";
import { HealthCheckAdapter } from "./adapters/health-check-adapter.js";
import { JobAuthConfigPort } from "./adapters/auth-ports-adapter.js";
import { jobServiceRouteHandler } from "./service-routes.js";
import { registerSystemTriggerRoutes } from "./controllers/nats-sub/system-trigger-request.js";
import { reconcileSchedules } from "./services/schedule-service.js";
import { resealPayloadSources } from "./services/source-resealer.js";
import { startRunRecorder, JOBS_STREAM } from "./services/run-recorder.js";
import { startDueForwarder } from "./services/due-forwarder.js";
import { startCallableCatalog } from "./services/callable-catalog.js";
import { startTriggersEngine, refreshTrigger } from "./services/triggers-engine.js";
import { JobTriggersService } from "./modules/jobs/jobs.service.js";
import { JOB_NAV } from "./nav-declaration.js";
import { JOB_EVENTS } from "./events-declaration.js";

// ── Docker-dev enforcement — the boot-level refusal (spec D11) ─────────────
// Lane chancellor-docker-dev, user directive 2026-12-18: "totale, senza
// possibilità di tornare a lavorare come ora". `pnpm dev` already refuses
// (scripts/refuse-host-dev.mjs) but a direct `bun src/index.ts` bypasses
// package.json entirely — measured breach: temp/dev/chancellor-manual.sh.
// This guard closes the breach at the only choke point no invocation can
// skip: the process itself.
//
// Why `/.dockerenv` is the correct discriminant HERE: this file is the
// SOURCE entry — it executes only in dev shapes. Production never runs it:
// the runtime image COPYs only `dist/` and boots `bun dist/index.js`, so
// the guard compiled into dist is dead code there (and every production
// shape is a container anyway). What remains is exactly the dev world:
//   - inside the dev container  → /.dockerenv present  → boot
//   - on the host (the breach)  → /.dockerenv absent   → refuse
//   - `--emit-docs` on host     → exempt: the docs pipeline short-circuits
//                                 before listen and never joins the fabric
if (!process.argv.includes("--emit-docs") && !existsSync("/.dockerenv")) {
  console.error(`
✖  chancellor does not boot on the host — docker-dev only, no exceptions.

   This refusal is the enforcement of the docker-dev doctrine: development
   happens exclusively inside the dev container, so that every feature lane
   is an isolated clone and the runtime is production-faithful.

   Start the container through the workspace dev-stack:

       node primebrick-workspace/scripts/dev-stack.mjs start chancellor

   The container bind-mounts this tree — edit sources normally, the polling
   watcher inside restarts the service. Health: http://localhost:3006/health
`);
  process.exit(1);
}

async function main(): Promise<void> {
  await createMicroservice({
    serviceName: "chancellor",
    schemas: OWNED_SCHEMAS,
    serviceDisplayName: "Chancellor",
    serviceDescription:
      "Jobs orchestration — sole writer of jobs.schedule.*, triggers engine over job_triggers, run-history tap on jobs.result.>",
    icon: "list-clock",
    iconType: "icon",

    // Root level — this module is part of the `system` level: its FE route
    // prefix is derived as `/{part_of}/{code}` = /system/chancellor (validated at
    // registration; the prefix is never free-chosen).
    partOf: "system",

    // Module display-name key — resolved against this service's own
    // `chancellor.translations` namespace by every UI surface (launcher,
    // breadcrumbs, module menus); fallback: raw registry `name`.
    labelKey: "chancellor.module.name",

    // Module self-declaration — persisted in service_registry.endpoints.nav.
    // The job module OWNS /system/chancellor: nav links, route census entries and
    // the remote chunk URL are published by this service, never hardcoded
    // inside another module's nav registry.
    nav: JOB_NAV,
    events: JOB_EVENTS,

    // Closed-set env contract (DATABASE_URL only) is
    // enforced by assertDbEnv() inside createMicroservice — envSchema has
    // no keys left to declare.
    envSchema: {},

    initDal,
    dalClose: async () => { await getDal().close(); },
    // standards-exempt: getPool — createMicroservice fabric key wiring reads vault material via direct DAL (sanctioned seam)
    dalPool: () => getDal().getPool(),
    dbBanner: () => pgServerBanner(getDal(), process.env.DATABASE_URL!),

    // Step 2.5 — own-schema migrations BEFORE ConfigLoader/registration.
    // Engine reads mode from chancellor.config_entries (key db_migration.mode).
    // Mode lives in chancellor.config_entries (key db_migration.mode) — never env.
    // Trust: dev-signed manifests are accepted only outside production.
    dbPatches: {
      engine: dalMigrations,
      // standards-exempt: getPool — dbPatches migration engine needs the raw pool (sanctioned seam)
      pool: () => getDal().getPool(),
      patchesDir: join(process.cwd(), "db-meta", "patches"),
      entityRegistry: [...ENTITY_REGISTRY],
      // Trust is a property of the TARGET DATABASE, never of the process
      // shape: the docker-dev container is production-shaped by construction
      // (NODE_ENV=production — the sdk binds 0.0.0.0 on it, deliberately
      // without opt-in) yet migrates the shared DEV database whose patches
      // are dev-signed. The dev-stack docker entry declares the dev posture
      // explicitly via PRIMEBRICK_MIGRATION_TRUST=dev; absence keeps the
      // safe release-only default under production. Boot-construction env —
      // same class as DATABASE_URL, unreadable from config_entries by
      // construction (trust is needed before the db can be read at all).
      allowedTrust:
        process.env.NODE_ENV === "production" && process.env.PRIMEBRICK_MIGRATION_TRUST !== "dev"
          ? ["release"]
          : ["dev", "release"],
    },

    // Shared system job — the SDK mounts `chancellor.partition_maintenance` and
    // materializes its trigger only when the registry carries a maintained
    // surface (@Partition / @AuditTrail / @Retention). Trigger row = the
    // schedule of record (user-governed).
    partitionMaintenance: dalMigrations.makePartitionMaintenanceJob(ENTITY_REGISTRY),
    sequenceRevive: dalMigrations.makeSequenceReviveJob(),

    configRepositoryAdapter: () => new ConfigRepositoryAdapter(),
    authConfigPort: (configLoader) => new JobAuthConfigPort(configLoader),
    healthCheckPort: () => new HealthCheckAdapter(getDal()),

    // The devwatch probe surfaces through /health ONLY in the dev container
    // (PRIMEBRICK_DEV_CONTAINER is injected by the dev-stack docker entry,
    // never by any production shape). Boot-construction wiring — same env
    // class as DATABASE_URL. Governed RPC routes cannot serve it: the fabric
    // requires the internal request signature even on Permission.PUBLIC
    // (measured 2026-12-18 — raw host fetch → 401 AUTH_SIGNATURE_MISSING).
    ...(process.env.PRIMEBRICK_DEV_CONTAINER === "1"
      ? { customHealthChecks: { devwatch: devwatchHealthCheck } }
      : {}),

    routeHandler: jobServiceRouteHandler,

    onReady: async (ctx) => {
      // Entity-event emission wiring — HERE, never in initDal: the first
      // NatsClient.getConnection() caller wins the singleton, and a pre-config
      // call resolves the loopback default — fatal inside containers where
      // loopback is the container itself (latent defect exposed by the
      // docker-dev migration, 2026-12-18). At onReady the configured connect
      // (createMicroservice step: nats_url from config_entries) already holds.
      await wireEntityEventEmission(getDal(), "chancellor");
      // JOBS stream — scheduler storage. Wildcards kept NARROW on purpose:
      // `jobs.ctl.*` request subjects must NOT be captured by the stream
      // or the PubAck impersonates the correlation reply.
      // `jobs.payload.>` — the TOC-5a source subjects (`jobs.payload.chancellor.<uuid>`,
      // rollup-compacted one-per-trigger) the scheduler dereferences at fire
      // time; outside the stream they would evaporate and the fire would
      // carry nothing.
      // Retention honesty (WP-C): the JOBS stream carries the cap bound —
      // schedule declarations are re-armed by the periodic reconcile when
      // they expire (rescue proven live in the WP-C spec), payload sources
      // are refreshed by the 12h reseal cycle; transient lanes simply die.
      // The cap doubles as the key-history window: ciphertext and the
      // generations that sealed it expire together.
      await NatsClient.ensureStream(JOBS_STREAM, [
        "jobs.schedule.>",
        "jobs.due.>",
        "jobs.result.>",
        "jobs.cancel.>",
        "jobs.payload.>",
      ], { allowMsgSchedules: true, syncSubjects: true, maxAgeSecs: MESH_RETENTION_CAP_SECS });

      await registerSystemTriggerRoutes();
      await startRunRecorder();
      await startDueForwarder();
      await startCallableCatalog();
      await startTriggersEngine();
      // Mirror-vs-NATS reconcile LAST — the engine has just re-armed
      // schedule-only triggers, so the live-declaration comparison is
      // stable. Purges stale declarations left by out-of-band writes;
      // armed-missing rows are rescued via the engine's refreshTrigger
      // (it re-derives the schedule from the owning trigger row).
      // dead-owner rows are dropped via the triggers liveness census —
      // a soft-deleted owner can never re-arm, so its schedule mirror and
      // any live declaration are residues, never rescued.
      const ownerCensus = new JobTriggersService();
      const reconcileOpts = {
        rescueTrigger: refreshTrigger,
        deadTriggerUuids: (uuids: string[]) => ownerCensus.deadUuidsAmong(uuids),
      };
      await reconcileSchedules(reconcileOpts);
      // Periodic reconcile — boot-only left post-boot drift (out-of-band
      // purges, NATS wipes) invisible until restart. Interval is
      // config-governed: `reconcile_interval_ms` in chancellor.config_entries,
      // 0 disables. Re-running the same self-healing function keeps one
      // truth-sync code path for boot and steady state.
      const reconcileMs = ctx.configLoader.getTyped("reconcile_interval_ms", Number) ?? 300_000;
      if (reconcileMs > 0) {
        setProcessInterval("schedule-reconcile", reconcileMs, () => {
          reconcileSchedules(reconcileOpts).catch((err) => {
            logger.warn(`periodic schedule reconcile failed (${String(err)})`, { tags: ["jobs"] });
          });
        });
      }
      // TOC-5b payload-source reseal — boot pass + config-governed periodic
      // (`reseal_interval_ms`, 0 disables, default 12h). Rotation runs on a
      // 7-day cap, so a twice-daily pass re-wraps every source long before
      // its generation leaves the retained window. Same one-function rule
      // as reconcile: boot and steady state share the single code path.
      await resealPayloadSources().catch((err) => {
        logger.warn(`boot source reseal failed (${String(err)})`, { tags: ["jobs"] });
      });
      const resealMs = ctx.configLoader.getTyped("reseal_interval_ms", Number) ?? 43_200_000;
      if (resealMs > 0) {
        setProcessInterval("source-reseal", resealMs, () => {
          resealPayloadSources().catch((err) => {
            logger.warn(`periodic source reseal failed (${String(err)})`, { tags: ["jobs"] });
          });
        });
      }
    },
  });
}

main().catch((err) => {
  logger.error("fatal", { tags: ["chancellor"], error: err });
  process.exit(1);
});
