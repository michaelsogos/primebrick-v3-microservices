/**
 * primebrick-crm — CRM playground/case-study module.
 *
 * This service is a PLAYGROUND for the module-ownership architecture, NOT a
 * business or product module: it exists to prove that a module can own its
 * navigation, route prefixes and translations via service registration —
 * and it will eventually be split out into a standalone product.
 *
 * What it does today: declares the crm module (nav + route census) so the
 * module switcher and route ownership resolve `/crm/customers`
 * to `crm` instead of being borrowed from another module's static
 * registry — AND owns the `customer` domain entity end-to-end (entity class,
 * `crm.customers` table, `/api/v1/entities/customer/*` routes, meta, export
 * pipeline, `crm.entities.customer.*` translations).
 *
 * Run from a terminal: `pnpm dev` inside primebrick-us-v3/crm.
 */
import "dotenv/config";
import "reflect-metadata";
import { join } from "node:path";
import {
  createMicroservice,
  logger,
  pgServerBanner,
} from "@primebrick/sdk";
import * as dalMigrations from "@primebrick/dal-pg";
import { initDal, getDal, syncCrmMesh, OWNED_SCHEMAS , wireCrmRotationSweep} from "./db/dal.js";
import { ENTITY_REGISTRY } from "./domain/entities/registry.js";
import { ConfigRepositoryAdapter } from "./adapters/config-repository-adapter.js";
import { HealthCheckAdapter } from "./adapters/health-check-adapter.js";
import { CrmAuthConfigPort } from "./adapters/auth-ports-adapter.js";
import { CRM_NAV } from "./nav-declaration.js";
import { CRM_EVENTS } from "./events-declaration.js";
import { subscribeFakeEventEmitter } from "./controllers/nats-sub/fake-event-emitter.js";
import { compositeRouteHandler } from "./controllers/http/composite-route.js";

async function main(): Promise<void> {
  await createMicroservice({
    serviceName: "crm",
    schemas: OWNED_SCHEMAS,
    serviceDisplayName: "CRM",
    serviceDescription:
      "CRM playground — module-ownership case study: nav, route census and translations declared via service registration.",
    icon: "users-round",
    iconType: "icon",

    // Root level — the CRM module IS its own root level: its FE route
    // prefix is `/{part_of}/{code}` = /crm (validated at registration).
    partOf: "crm",

    // Module display-name key — resolved against this service's own
    // `crm.translations` namespace by every UI surface (launcher,
    // breadcrumbs, module menus); fallback: raw registry `name`.
    labelKey: "crm.module.name",

    // Module self-declaration — persisted in service_registry.endpoints.nav.
    // The crm module IS its own root: every surface lives under /crm —
    // the documented single-namespace contract (partOf === code).
    nav: CRM_NAV,

    // Emitted-event vocabulary — persisted in endpoints.events and served
    // on /modules; job rules pick these subjects in `event_subject` and
    // read their payload_schema for `$.` path suggestions. PoC: nothing
    // emits them for real yet — the crm.emit_fake_event callable does.
    events: CRM_EVENTS,

    // Closed-set env contract (DATABASE_URL only) is
    // enforced by assertDbEnv() inside createMicroservice — envSchema has
    // no keys left to declare.
    envSchema: {},

    initDal,
    dalClose: async () => { await getDal().close(); },
    // standards-exempt: getPool — createMicroservice fabric key wiring reads vault material via direct DAL (sanctioned seam)
    dalPool: () => getDal().getPool(),
    dbBanner: () => pgServerBanner(getDal(), process.env.DATABASE_URL!),

    // Own-schema migrations BEFORE ConfigLoader/registration.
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
      // (reference pattern: chancellor, fleet-wide in the docker-dev wave)
      allowedTrust:
        process.env.NODE_ENV === "production" && process.env.PRIMEBRICK_MIGRATION_TRUST !== "dev"
          ? ["release"]
          : ["dev", "release"],
    },

    // Shared system job — the SDK mounts `crm.partition_maintenance` and
    // materializes its trigger only when the registry carries a maintained
    // surface (@Partition / @AuditTrail / @Retention). Trigger row = the
    // schedule of record (user-governed).
    partitionMaintenance: dalMigrations.makePartitionMaintenanceJob(ENTITY_REGISTRY),
    sequenceRevive: dalMigrations.makeSequenceReviveJob(),

    configRepositoryAdapter: () => new ConfigRepositoryAdapter(),
    authConfigPort: (configLoader) => new CrmAuthConfigPort(configLoader),
    healthCheckPort: () => new HealthCheckAdapter(getDal()),

    // Service-owned HTTP surface — entity CRUD + /api/v1/openapi.json
    // derive from ONE declaration (makeServiceRoutes). No NATS streams.
    routeHandler: compositeRouteHandler,

    onReady: async () => {
      // FLE mesh boot sync (piece 11 anatomy point 3) — after the factory
      // boot wired the Redis cache; fail-closed covers the window before it.
      await syncCrmMesh();
      // piece-10 fork-C rotation sweep wiring — boot self-heal + event liveness
      await wireCrmRotationSweep();
      // PoC fake-event emitter — publishes canned/overridable payloads on
      // the declared crm.* event subjects, forwarding caller auth so
      // user-lane rules can arm. Removed when real sales logic emits them.
      await subscribeFakeEventEmitter();
    },
  });
}

main().catch((err) => {
  logger.error("fatal", { tags: ["crm"], error: err });
  process.exit(1);
});
