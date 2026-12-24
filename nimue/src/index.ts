import "dotenv/config";
import "reflect-metadata";
import { join } from "node:path";
import { createMicroservice, logger, pgServerBanner } from "@primebrick/sdk";
import * as dalMigrations from "@primebrick/dal-pg";
import { ENTITY_REGISTRY } from "./domain/entities/registry.js";
import { runEmbeddingPipeline } from "./services/embedding-pipeline.js";
import { initDal, getDal, OWNED_SCHEMAS } from "./db/dal.js";

import { startDocsPackSubscriber } from "./controllers/nats-sub/docs-pack-subscriber.js";
import { aiRouteHandler } from "./service-routes.js";
import {
  ConfigRepositoryAdapter,
  HealthCheckAdapter,
  AiAuthConfigPort,
} from "./adapters/index.js";
import { initAiConfig, aiConfig } from "./config/ai-config.js";
import { AI_NAV } from "./nav-declaration.js";
import { AI_EVENTS } from "./events-declaration.js";

async function main(): Promise<void> {
  await createMicroservice({
    serviceName: "nimue",
    // Vault custody (arch-vault-kms M10 V1): llm_api_key migrates out of
    // config_entries at first boot — required=false because local mistral.rs
    // legitimately runs keyless (the "not-required" fallback is semantic).
    // Owned schemas — service identity as code (db/dal.ts OWNED_SCHEMAS);
    // env cannot mutate it (DATABASE_SCHEMA is a boot violation).
    schemas: OWNED_SCHEMAS,
    vaultSecrets: [{ key: "llm_api_key", required: false }],
    serviceDisplayName: "AI Assistants Management",
    labelKey: "nimue.module.name",
    serviceDescription: "AI chat microservice with RAG knowledge base",
    icon: "sparkles",
    iconType: "icon",

    // Root level — system module: route prefix /system/ai.
    partOf: "system",

    // Module self-declaration — persisted in service_registry.endpoints.nav.
    // The ai module OWNS its sheet panels (`nimue.*`): the host sheet engine
    // mounts the content chunk at runtime, exactly like remote pages.
    nav: AI_NAV,
    events: AI_EVENTS,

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
    // Mode lives in ai.config_entries (key db_migration.mode) — never env.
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

    // Shared system job — the SDK mounts `nimue.partition_maintenance` and
    // materializes its trigger when the registry carries a maintained
    // surface (@Partition / @AuditTrail / @Retention). Trigger row = the
    // schedule of record (user-governed).
    partitionMaintenance: dalMigrations.makePartitionMaintenanceJob(ENTITY_REGISTRY),
    sequenceRevive: dalMigrations.makeSequenceReviveJob(),

    configRepositoryAdapter: () => new ConfigRepositoryAdapter(),
    authConfigPort: (configLoader) => new AiAuthConfigPort(configLoader),
    // Lazy: getDal() only works after initDal ran inside createMicroservice.
    healthCheckPort: () => new HealthCheckAdapter(getDal()),

    routeHandler: aiRouteHandler,

    customHealthChecks: {
      llm: async () => new HealthCheckAdapter(getDal()).checkLlm(aiConfig("llm_base_url") ?? "http://localhost:8080/v1"),
    },

    onReady: async (ctx) => {
      // Runtime config holder — every module reads ai.config_entries via
      // aiConfig() from here on. env-policy: only DATABASE_URL is env.
      initAiConfig(ctx.configLoader);

      // Filesystem pipeline — DEV FALLBACK ONLY. In production the KB is
      // fed by service docs packs (lifecycle pull below); the FS pipeline
      // couples the service to the v3-docs repo layout and is opt-in via
      // the `docs_fs_pipeline` config key.
      if (aiConfig("docs_fs_pipeline") === "true") {
        const docsPath = aiConfig("docs_path") ?? join(process.cwd(), "..", "..", "primebrick-v3-docs", "pages");
        void runEmbeddingPipeline(docsPath)
          .then((s) => logger.info(`done: ${s.chunks_embedded} embedded, ${s.chunks_skipped} skipped, ${s.chunks_deleted} deleted (${s.duration_ms}ms)`, { tags: ["docs-reconcile"] }))
          .catch((err) => logger.error("failed", { tags: ["docs-reconcile"], error: err instanceof Error ? err.message : err }));
      }

      // Docs-pack lifecycle ingestion (R.52): pull-on-change — bricks
      // declare their pack's content hash inside every registration frame,
      // the backend announces its own on service.docs_pack_announce; the
      // hash gate pulls only on change or first sight. Steady state is
      // zero pulls; undeclared packs are never queried.
      await startDocsPackSubscriber();

    },
  });
}

main().catch((error) => {
  logger.error("Fatal error", { tags: ["core"], error });
  process.exit(1);
});