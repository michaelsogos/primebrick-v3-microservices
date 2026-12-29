import "dotenv/config";
import "reflect-metadata";
import { join } from "node:path";
import { createMicroservice, logger, pgServerBanner, CachingApiKeyPort, NatsApiKeyPort, getSdkCachePort } from "@primebrick/sdk";
import * as dalMigrations from "@primebrick/dal-pg";
import { initDal, getDal, syncHeraldMesh, OWNED_SCHEMAS , wireHeraldRotationSweep} from "./db/dal.js";
import { ENTITY_REGISTRY } from "./domain/entities/registry.js";
import { subscribeToEmailSendRequests } from "./controllers/nats-sub/email-send.js";
import { subscribeToNotifyRequests, notifyToSendRequest } from "./controllers/nats-sub/notify.js";
import { reconcileProductDefaultRules } from "./modules/rules/product-defaults.js";
import { installRuleRearmSweep } from "./modules/rules/rearm-sweep.js";
import { EmailService } from "./services/email-service.js";
import { subscribeToWebhooks, setWebhookApiKeyPort } from "./controllers/nats-sub/webhook-subscriber.js";
import { compositeRouteHandler } from "./controllers/http/composite-route.js";
import { HERALD_NAV } from "./nav-declaration.js";
import { HERALD_EVENTS } from "./events-declaration.js";
import { HeraldAuthConfigPort } from "./adapters/auth-ports-adapter.js";
import {
  ConfigRepositoryAdapter,
  HealthCheckAdapter,
} from "./adapters/index.js";

async function main(): Promise<void> {
  await createMicroservice({
    serviceName: "herald",
    schemas: OWNED_SCHEMAS,
    serviceDisplayName: "Herald",
    labelKey: "herald.module.name",
    serviceDescription: "Transactional communication gateway — multi-channel send, templates, providers",
    icon: "mail",
    iconType: "icon",

    // Root level — system module: route prefix /system/herald.
    partOf: "system",

    // Module self-declaration — persisted in service_registry.endpoints.nav.
    // The providers list is host-rendered; create/edit are remote chunks
    // owned by this service (fe/ → herald-pages.js).
    nav: HERALD_NAV,
    events: HERALD_EVENTS,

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
    // Mode lives in herald.config_entries (key db_migration.mode).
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
      // (reference pattern: chancellor, fleet-wide in the docker-dev wave)
      allowedTrust:
        process.env.NODE_ENV === "production" && process.env.PRIMEBRICK_MIGRATION_TRUST !== "dev"
          ? ["release"]
          : ["dev", "release"],
    },

    // Shared system job — the SDK mounts `herald.partition_maintenance`
    // and materializes its trigger only when the registry carries a
    // maintained surface (@Partition / @AuditTrail / @Retention). Trigger
    // row = the schedule of record (user-governed).
    partitionMaintenance: dalMigrations.makePartitionMaintenanceJob(ENTITY_REGISTRY),
    sequenceRevive: dalMigrations.makeSequenceReviveJob(),

    configRepositoryAdapter: () => new ConfigRepositoryAdapter(),
    authConfigPort: (configLoader) => new HeraldAuthConfigPort(configLoader),
    apiKeyPort: () =>
      new CachingApiKeyPort(new NatsApiKeyPort(3000), () => getSdkCachePort()),
    healthCheckPort: () => new HealthCheckAdapter(getDal()),

    routeHandler: compositeRouteHandler,
    endpoints: {
      // fire-and-forget: publisher never waits for a processing result
      nats_send: "nats://herald.send.email (fire-and-forget)",
      // inbound webhooks arrive via the `webhook` ingress service →
      // JetStream durable consumer (see controllers/nats-sub/)
      nats_webhook: "nats://webhook.herald.received (durable)",
    },

    authDependencySetters: [
      (cfg, apiKeyPort) => {
        if (!apiKeyPort) return;
        setWebhookApiKeyPort(apiKeyPort);
      },
    ],

    onReady: async () => {
      // FLE mesh boot sync (CRM precedent) — after the factory boot wired
      // the Redis cache, BEFORE any dispatch/write can touch a secured
      // column: fail-closed covers the window before it.
      await syncHeraldMesh();
      // piece-10 fork-C rotation sweep wiring — boot self-heal + event liveness
      await wireHeraldRotationSweep();
      const emailService = new EmailService();
      subscribeToEmailSendRequests(async (request, actorId) => {
        const accepted = await emailService.acceptSend(request, actorId);
        if (accepted.log_uuid) {
          const log_uuid = accepted.log_uuid;
          void emailService.dispatchRow(log_uuid, actorId).catch((error) =>
            logger.error("Detached dispatch failed", { tags: ["nats-sub"], error }),
          );
        }
        return accepted;
      });
      // `herald.notify` — the machine door: same taken-charge pipeline
      // in-process, never a roundtrip back onto the send subject.
      subscribeToNotifyRequests(async (request, actorId) => {
        const accepted = await emailService.acceptSend(notifyToSendRequest(request), actorId);
        if (accepted.log_uuid) {
          const log_uuid = accepted.log_uuid;
          void emailService.dispatchRow(log_uuid, actorId).catch((error) =>
            logger.error("Detached notify dispatch failed", { tags: ["nats-sub"], error }),
          );
        }
        return accepted;
      });
      await emailService.sweepPending();
      setInterval(() => {
        void emailService.sweepPending().catch(() => {});
      }, 60_000);
      // fire-and-forget per costruzione: jetstreamSubscribe ritenta all'infinito
      // con backoff quando lo stream WEBHOOK non esiste (mesh senza ingress
      // webhook — misurato 2026-12-28) — un await qui e' un await sull'infinito
      // e blocca reconcileProductDefaultRules + installRuleRearmSweep a valle,
      // lasciando herald mezzo-morto (mail ok, regole mute). Stessa disciplina
      // dei fratelli send/notify: il retry interno E' la convergenza.
      void subscribeToWebhooks().catch((error) =>
        logger.error("webhook subscription failed terminally", { tags: ["nats-sub"], error }),
      );
      // Product-default rules reconcile (arch-notification-system S3) —
      // creation-only, never resurrects user deletions, never overwrites
      // admin tuning. Best-effort: failures log loud and retry next boot.
      await reconcileProductDefaultRules();
      // Rule-trigger rearm sweep — the data-driven twin of the SDK's
      // system-job retry cadence: re-converges every live rule's trigger
      // onto the jobs control plane at boot and on a 30s interval.
      // Mandatory after an engine re-genesis (the
      // job→chancellor migration): without it, rules whose triggers were
      // never re-armed would silently stop firing.
      installRuleRearmSweep();
    },
  });
}

main().catch((error) => {
  logger.error("Fatal error", { tags: ["core"], error });
  process.exit(1);
});
