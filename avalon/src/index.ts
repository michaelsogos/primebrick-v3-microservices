import "dotenv/config";
import "reflect-metadata";
import { join } from "node:path";
import { peekVaultSecrets,
  ServiceRegistrar,
  readServiceVersion,
  createMicroservice,
  logger,
  pgServerBanner,
  CachingApiKeyPort,
  NatsApiKeyPort,
  getSdkCachePort,
  NatsClient,
} from "@primebrick/sdk";
import * as dalMigrations from "@primebrick/dal-pg";
import { initDal, getDal, OWNED_SCHEMAS, syncAvalonMesh , wireAvalonRotationSweep} from "./db/dal.js";
import { ENTITY_REGISTRY } from "./domain/entities/registry.js";
import {
  ConfigRepositoryAdapter,
  HealthCheckAdapter,
  AvalonAuthConfigPort,
} from "./adapters/index.js";
import { avalonRouteHandler } from "./service-routes.js";
import { AVALON_EVENTS } from "./events-declaration.js";
import { AVALON_NAV } from "./nav-declaration.js";
import { VAULT_NAV } from "./vault-nav-declaration.js";
import { provisionPhysicalBuckets } from "./services/bucket-provisioning.js";
import { getScanWritebackService } from "./services/scan-writeback.js";

async function main(): Promise<void> {

  await createMicroservice({
    serviceName: "avalon",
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

    // Root level — system module: route prefix /system/avalon.
    partOf: "system",

    // Module self-declaration — persisted in service_registry.endpoints.nav.
    // S4.2: host-rendered admin governance surfaces only (list/create/detail).
    nav: AVALON_NAV,
    events: AVALON_EVENTS,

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
    // Mode lives in avalon.config_entries (key db_migration.mode).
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

    // Shared system job — the SDK mounts `avalon.partition_maintenance`
    // and materializes its trigger only when the registry carries a
    // maintained surface (@Partition / @AuditTrail / @Retention).
    partitionMaintenance: dalMigrations.makePartitionMaintenanceJob(ENTITY_REGISTRY),
    sequenceRevive: dalMigrations.makeSequenceReviveJob(),

    configRepositoryAdapter: () => new ConfigRepositoryAdapter(),
    authConfigPort: (configLoader) => new AvalonAuthConfigPort(configLoader),
    apiKeyPort: () =>
      new CachingApiKeyPort(new NatsApiKeyPort(3000), () => getSdkCachePort()),
    healthCheckPort: () => new HealthCheckAdapter(getDal()),

    routeHandler: avalonRouteHandler,
    endpoints: {},
    // DMZ anatomy (kay precedent — measured missing 2026-12-19 by the avalon
    // rename spec's byte-roundtrip): the S3 surface is machine-public, the
    // credential IS the authentication (SigV4 fail-closed inside), so the
    // platform internal-provenance wall must not ask it for service-to-service
    // signatures — no M2M client could ever carry one.
    // serve_public_asset joins the exemption for the same structural reason
    // (S-ASSETS): the mail client fetching a published asset is anonymous
    // internet traffic by construction — it carries no platform identity and
    // never could. The route IS the security boundary: active-status check,
    // frozen-version TOCTOU scan re-check, sha256 integrity witness,
    // enumeration indistinguishability. Obscurity is never the defense.
    identityExemptPaths: [/^\/s3(\/|$)/, /^\/api\/v1\/actions\/serve_public_asset$/],

    onReady: async (ctx) => {
      // FLE mesh boot sync (CRM precedent) — after the factory boot wired the
      // Redis cache; secured writes fail closed until a sync succeeds.
      await syncAvalonMesh();
      // piece-10 fork-C rotation sweep wiring — boot self-heal + event liveness
      await wireAvalonRotationSweep();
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

      // S4 writeback rework (2026-12-18) — the verdict writeback consumer:
      // avscan is a pure scanner (zero database), the scan_state transition
      // lands HERE inside the governed write path — entity events fire
      // automatically, audit stamps through the actor pipeline. Disjoint
      // filter subjects partition the workqueue stream cleanly with the
      // avscan-worker consumer (scan.requested is theirs, never ours).
      const writeback = getScanWritebackService();
      await NatsClient.jetstreamSubscribe({
        stream: "AVSCAN",
        durable: "avalon-scan-verdicts",
        filterSubject: "avscan.scan.completed",
        consumer: {
          batch: 4,
          ackWaitMs: 60000,
          maxDeliver: 5, // writeback must land — transient PG failures retry beyond the scanner's own budget
          maxAckPending: 8,
        },
        isTerminal: () => false,
        handler: async (facts) => {
          await writeback.applyVerdict(facts as never);
        },
      });
      await NatsClient.jetstreamSubscribe({
        stream: "AVSCAN",
        durable: "avalon-scan-attempt-evidence",
        filterSubject: "avscan.scan.attempt_failed",
        consumer: {
          batch: 8,
          ackWaitMs: 30000,
          maxDeliver: 5,
          maxAckPending: 16,
        },
        isTerminal: () => false,
        handler: async (facts) => {
          await writeback.recordAttemptFailure(facts as never);
        },
      });

      // ── vault logical module registration (migration vault→avalon, lane
      // feature-user-vault-zeroknowledge 2026-12-19) — ONE process, TWO
      // modules. The vault user product is a logical module served by THIS
      // process: the brick as a separate deployable unit is dead. This second
      // registrar heartbeats the vault registry row carrying THIS service's
      // own base_url — truthful backing: avalon IS the vault's serving
      // process, /svc/vault proxies here by construction.
      // Schema claim empty BY DESIGN: schema vault is owned and claimed by
      // the avalon row — the BE one-module-one-schema ownership enforcement
      // would reject a double claim; translations resolve by the code→schema
      // naming convention (module vault → vault.translations) regardless.
      const vaultBaseUrl = process.env.PRIMEBRICK_ADVERTISE_URL ?? ctx.configLoader.require("service_base_url");
      const vaultModuleRegistrar = new ServiceRegistrar(NatsClient, {
        serviceCode: "vault",
        baseUrl: vaultBaseUrl,
        endpoints: {
          health: `${vaultBaseUrl}/health`,
          nav: VAULT_NAV,
        },
        partOf: "vault",
        service_version: readServiceVersion(),
        name: "Vault",
        description:
          "Zero-knowledge user vault — personal and organization secret spaces; the server stores and serves opaque ciphertext only",
        is_behind_scaler: false,
        icon: "package",
        icon_type: "icon",
        gatewayUrl: ctx.configLoader.require("be_base_url"),
        schemas: [],
        codeSource: "derived",
      });
      await vaultModuleRegistrar.register();
    },
  });
}

main().catch((err) => {
  logger.error("fatal", { tags: ["avalon"], error: err });
  process.exit(1);
});

