import "dotenv/config";
import "reflect-metadata";
import { join } from "node:path";
import { createMicroservice, logger, pgServerBanner, CachingApiKeyPort, NatsApiKeyPort, getSdkCachePort } from "@primebrick/sdk";
import * as dalMigrations from "@primebrick/dal-pg";
import { initDal, getDal, syncEmailsenderMesh, OWNED_SCHEMAS } from "./db/dal.js";
import { ENTITY_REGISTRY } from "./domain/entities/registry.js";
import { subscribeToEmailSendRequests } from "./controllers/nats-sub/email-send.js";
import { EmailService } from "./services/email-service.js";
import { subscribeToWebhooks, setWebhookApiKeyPort } from "./controllers/nats-sub/webhook-subscriber.js";
import { compositeRouteHandler } from "./controllers/http/composite-route.js";
import { EMAILSENDER_NAV } from "./nav-declaration.js";
import { EMAILSENDER_EVENTS } from "./events-declaration.js";
import { EmailSenderAuthConfigPort } from "./adapters/auth-ports-adapter.js";
import {
  ConfigRepositoryAdapter,
  HealthCheckAdapter,
} from "./adapters/index.js";

async function main(): Promise<void> {
  await createMicroservice({
    serviceName: "emailsender",
    schemas: OWNED_SCHEMAS,
    serviceDisplayName: "Communications Management",
    labelKey: "emailsender.module.name",
    serviceDescription: "Email sending microservice",
    icon: "mail",
    iconType: "icon",

    // Root level — system module: route prefix /system/emailsender.
    partOf: "system",

    // Module self-declaration — persisted in service_registry.endpoints.nav.
    // The providers list is host-rendered; create/edit are remote chunks
    // owned by this service (fe/ → emailsender-pages.js).
    nav: EMAILSENDER_NAV,
    events: EMAILSENDER_EVENTS,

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
    // Mode lives in emailsender.config_entries (key db_migration.mode).
    dbPatches: {
      engine: dalMigrations,
      // standards-exempt: getPool — dbPatches migration engine needs the raw pool (sanctioned seam)
      pool: () => getDal().getPool(),
      patchesDir: join(process.cwd(), "db-meta", "patches"),
      entityRegistry: [...ENTITY_REGISTRY],
      allowedTrust:
        process.env.NODE_ENV === "production" ? ["release"] : ["dev", "release"],
    },

    // Shared system job — the SDK mounts `emailsender.partition_maintenance`
    // and materializes its trigger only when the registry carries a
    // maintained surface (@Partition / @AuditTrail / @Retention). Trigger
    // row = the schedule of record (user-governed).
    partitionMaintenance: dalMigrations.makePartitionMaintenanceJob(ENTITY_REGISTRY),
    sequenceRevive: dalMigrations.makeSequenceReviveJob(),

    configRepositoryAdapter: () => new ConfigRepositoryAdapter(),
    authConfigPort: (configLoader) => new EmailSenderAuthConfigPort(configLoader),
    apiKeyPort: () =>
      new CachingApiKeyPort(new NatsApiKeyPort(3000), () => getSdkCachePort()),
    healthCheckPort: () => new HealthCheckAdapter(getDal()),

    routeHandler: compositeRouteHandler,
    endpoints: {
      // fire-and-forget: publisher never waits for a processing result
      nats_send: "nats://emailsender.send (fire-and-forget)",
      // inbound webhooks arrive via the `webhook` ingress service →
      // JetStream durable consumer (see controllers/nats-sub/)
      nats_webhook: "nats://webhook.emailsender.received (durable)",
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
      await syncEmailsenderMesh();
      const emailService = new EmailService();
      subscribeToEmailSendRequests(async (request, actorId) => {
        const accepted = await emailService.acceptSend(request, actorId);
        if (accepted.logUuid) {
          const logUuid = accepted.logUuid;
          void emailService.dispatchRow(logUuid, actorId).catch((error) =>
            logger.error("Detached dispatch failed", { tags: ["nats-sub"], error }),
          );
        }
        return accepted;
      });
      await emailService.sweepPending();
      setInterval(() => {
        void emailService.sweepPending().catch(() => {});
      }, 60_000);
      await subscribeToWebhooks();
    },
  });
}

main().catch((error) => {
  logger.error("Fatal error", { tags: ["core"], error });
  process.exit(1);
});
