import "dotenv/config"; // must stay first — loads .env before any module reads it
import { logger, assertDbEnv, detectPackageIdentity } from '@primebrick/sdk';
import "./observability/logging-init.js"; // must stay first import — async console bridge
import cors from "cors";
import express, { type Response } from "express";
import cookieParser from "cookie-parser";
import { extJsonMiddleware, extJsonBodyParser, extJsonParse, Permission, NatsClient, subscribeSharedConfig, subscribeConfigChanged, logModuleStartup, logServiceStartup, resolveHttpBindHost, makeRpcRouter, composeRouteHandlers, createHttpServer } from "@primebrick/sdk";
import type { NatsConnection } from "@nats-io/transport-node";
import { mountModules } from "./modules/index.js";
import CasdoorSDK from "casdoor-nodejs-sdk";
import { getConfigEntriesService, type AuthConfigDb } from "./modules/auth/services/config-entries.service.js";
import { errorHandler } from "./http/error-handler.js";
import { initDal, getDal } from "./db/dal-gateway.js";
import { isDatabaseUnavailableError } from "./http/api-errors.js";
import { makeProtectedRouter } from "./http/protected-router.js";
import { rbacHandler } from "./modules/auth/rbac.middleware.js";
import { loadRoleMappings, initAuthPorts, getAuthPorts } from "./modules/auth/auth.middleware.js";
import { loadAuthConfig, getAuthConfig } from "./modules/auth/config.js";
import { initCache, closeCache, getRedisHealth, getCachePort } from "./cache/cache-port-holder.js";
import { initPresenceStore, closePresenceStore } from "./modules/collaboration/presence-store-holder.js";
import { collaborationBusRegistry } from "./modules/collaboration/collaboration-bus-registry.js";
import { startKeyspaceListener } from "./modules/collaboration/keyspace-listener.js";
import { startMarkerPersister, stopMarkerPersister } from "./modules/collaboration/marker-persister.js";
import { initMcpModule } from "./modules/mcp/index.js";
import { mountMcp } from "./controllers/http/mcp/index.js";
// Side-effect import: activates `Express.Request.user` type augmentation.
import "./modules/auth/express-augmentation.js";
import { ServiceRegistryService } from "./modules/system/service-registry.service.js";
import { ServiceLifecycleSubscriber } from "./controllers/nats-sub/service-lifecycle-subscriber.js";
import { startInternalRequestRoutes } from "./controllers/nats-sub/internal-request-routes.js";
import { initBackendIdentity } from "./modules/proxy/backend-identity.js";
import { initSecretVault, provisionSecretVault, wireFabricKeyProvider } from "./modules/secrets/secret-vault.js";
import { StaleDetectionJob } from "./controllers/nats-sub/stale-detection-job.js";
import { ModuleDiscoveryService } from "./modules/system/module-discovery.service.js";
import { serviceEventsBus } from "./modules/proxy/service-events-bus.js";
import { initBackendTelemetry, getTelemetryShared } from "./observability/telemetry.js";
import { authPublicRoutes } from "./controllers/http/auth/auth-public.routes.js";
import { authCredentialedRoutes } from "./controllers/http/auth/auth-credentialed.routes.js";
import { oauthPublicRoutes } from "./controllers/http/mcp/oauth-public.routes.js";
import { refreshSecurityRateLimitConfig, getSecurityRateLimitShared } from "./modules/auth/security-rate-limit-config.js";
import { getConfigVersion } from "./modules/auth/config-version.js";
import { refreshSecurityDetectionConfig, getSecurityDetectionShared } from "./modules/auth/security-detection-config.js";
import { mountSecurityDetectionJob } from "./modules/auth/security-detection-job.js";
import { readBackendVersion } from "./modules/system/health.service.js";
import { shutdownTelemetry, flushLogsSync, mountPartitionMaintenanceJob, mountSequenceReviveJob, snapshotCallables } from "@primebrick/sdk";
import { makePartitionMaintenanceJob, makeSequenceReviveJob } from "@primebrick/dal-pg";
import { ENTITY_REGISTRY } from "./domain/entities/registry.js";
import { apiEndpointEntities, apiEventEmissions } from "./modules/system/api-event-emissions.js";
import { enforceRouteGate, type RouteGateOptOut } from "./http/route-gate.js";

// Route-gate opt-out registry — the visible census of non-factory surface.
// Every entry: a raw/legacy route that is allowed to exist TEMPORARILY,
// with the reason that ratifies it. Shrinks as migration slices land.
const ROUTE_GATE_OPT_OUTS: RouteGateOptOut[] = [
  // ─── MCP protocol transport — PERMANENT opt-out ─────────────────────────
  // Streamable HTTP transport with its own bearer auth (requireBearerAuth) —
  // a protocol endpoint, never a factory route by design. Exact match: cannot
  // mask the oauth subpaths below.
  { match: "/mcp", reason: "MCP Streamable HTTP transport — protocol endpoint, own bearer auth (permanent)" },
  // ─── Authed surface — Phase 2 wiring (ratified plan scope) ───────────────
  { match: "/api/v1/modules", reason: "module discovery — authed surface, Phase 2 wiring" },
  { match: "/api/v1/system/services*", reason: "service registry reads/admin — authed surface, Phase 2 wiring" },
  { match: "/api/v1/system/mcp/*", reason: "mcp tool introspection — authed surface, Phase 2 wiring" },
  { match: "/api/v1/system/docs/pack", reason: "docs pack serving — authed surface, Phase 2 wiring" },
  { match: "/api/v1/system/organizations/active", reason: "authed surface, Phase 2 wiring" },
  { match: "/api/v1/system/roles/active", reason: "authed surface, Phase 2 wiring" },
  { match: "/api/v1/system/permissions", reason: "authed surface, Phase 2 wiring" },
  { match: "/api/v1/system/db-migration*", reason: "migration admin — authed surface, Phase 2 wiring" },
  { match: "/api/v1/system/translations*", reason: "authed translations reads — Phase 2 wiring (public variant already factory-migrated in S2)" },
  { match: "/api/v1/entities/translation*", reason: "translation entity CRUD — authed surface, Phase 2 wiring" },
  // ─── Platform proxies — internal class, Phase 2 wiring ───────────────────
  { match: "/svc/*", reason: "service proxy wildcard — internal class, Phase 2 wiring" },
  { match: "/api/v1/ai/*", reason: "ai proxy wildcard — internal class, Phase 2 wiring" },
  // ─── Collaboration presence — ory migration window ───────────────────────
  // Re-hosted on the legacy carrier (cross-lane note 2027-01-01): the factory
  // auth chain is casdoor-shaped (cookie name, OIDC-discovery transport,
  // token-claims role sourcing) and 401s every ory browser session — the
  // legacy carrier validates correctly through oryIntrospect. Shrinks back
  // to the factory carrier when the SDK chain is ory-complete.
  { match: "/api/v1/entities/:entity/:uuid/presence*", reason: "collaboration presence — legacy carrier for the ory migration window (factory auth chain casdoor-shaped, cross-lane note 2027-01-01)" },
];

// Closed-set env contract: DATABASE_URL is the ONLY env var this
// service may consume — any violation crashes before listen.
// (assertDbEnv treats DATABASE_SCHEMA as a reserved violation — schema
// identity lives in src/db/owned-schemas.ts, never in env.)
await assertDbEnv();

// Keyspace listener cleanup function (set during startup, called during shutdown)
let stopKeyspaceListener: (() => Promise<void>) | null = null;

const app = express();
// Closed-set env contract (assertDbEnv above): only DATABASE_URL may
// be consumed — the API port is a fixed product constant,
// not an env override.
const port = 3001; // fixed product constant — the platform gateway port

// SDK factory route chain (S2 migration + arch inversion): the ONE governed
// surface — served by the SDK carrier FIRST in the composition below, never
// through Express. The legacy surface keeps the Express carrier as a shrinking
// fallback until the last router is converted (Express expulsion slice).
// Edge auth wiring: lancelot IS the authenticating edge (STANDALONE shape),
// so the factory chain receives the domain auth ports — auth:"user" routes
// verify the browser session directly (bearer or access_token cookie).
// Lazy getter: initAuthPorts() runs in the post-listen boot tasks, after
// this composition is built. Microservices never wire this — they stay
// gateway-resolved behind the signed internal transport.
const edgeAuthDeps = { authPorts: () => getAuthPorts() ?? undefined };
const factoryRouteHandler = composeRouteHandlers(
  makeRpcRouter(authPublicRoutes, edgeAuthDeps),
  makeRpcRouter(oauthPublicRoutes, edgeAuthDeps),
  makeRpcRouter(authCredentialedRoutes, edgeAuthDeps),
  // collaborationRoutes intentionally absent for the ory migration window
  // (cross-lane note 2027-01-01): the factory auth chain is casdoor-shaped
  // and 401s every ory browser session — the collaboration surface rides the
  // legacy carrier (mountModules) until the SDK chain is ory-complete.
);
// Mount the MCP endpoint at /mcp BEFORE the ext-json body parser — wire
// sovereignty (mcp-facade-migration, measured 2026-12-30): the MCP surface
// speaks STANDARD JSON-RPC, a foreign protocol wire — ext-json coerces every
// integer to native bigint, and a bigint JSON-RPC id is neither string nor
// number for the MCP SDK schema, so every initialize died in validation.
// Mounted here, req.body is undefined and the transport owns the raw stream
// with plain JSON semantics. Auth is handled by requireBearerAuth inside
// mountMcp — NOT by the global authMiddleware, because MCP uses its own
// OAuth token verifier that populates req.auth (the MCP SDK's expected auth
// shape) rather than req.user. OAuth metadata is built lazily on each
// request so mountMcp is synchronous.
mountMcp(app, "/mcp");

// Use ext-json body parser instead of native express.json() to preserve
// BigInt precision in request bodies (e.g. config values for bigint type).
// ext-json is a superset of JSON: standard JSON is parsed correctly, and
// all integers are returned as native `bigint` (not just large ones).
app.use(extJsonBodyParser({ limit: "1mb" }));
app.use(cookieParser());
app.use(extJsonMiddleware());

type HealthCheckResult = { ok: boolean; version?: string; type?: string; model?: string; error?: string };

const BACKEND_VERSION = readBackendVersion();


// Use makeProtectedRouter for /modules endpoint
const apiRouter = makeProtectedRouter();
apiRouter.get("/modules", rbacHandler([Permission.AUTHENTICATED_USER]), async (req, res) => {
  // THE module discovery document — one access-filtered payload feeding the
  // launcher, sidebar, breadcrumb and the client-derived route census.
  // AUTHENTICATED_USER: discovery must work for ordinary users; WHAT they
  // see is governed by the `access.*` grant axis inside the service
  // (is_admin ⇒ access.system only — business roots need explicit grants).
  // Disabled rows never surface: `is_enabled === false` is the admin's
  // "do not expose" decision.
  // ?lang selects the language the `labels` seed is resolved in — the FE
  // passes the active uiLang; anything else falls back to en-GB.
  const lang =
    typeof req.query.lang === "string" && /^[a-z]{2,3}(-[a-zA-Z]{2,8}){1,2}$/i.test(req.query.lang)
      ? req.query.lang
      : "en-GB";
  // `x-pb-instance-pin` threads the lane identity into the aggregation —
  // the pinned instance's declaration wins for its code (E5). Production
  // clients never send it: behaviour identical for every replica.
  const pinHeader = req.headers["x-pb-instance-pin"];
  const pin = typeof pinHeader === "string" && pinHeader.length > 0 ? pinHeader : undefined;
  res.json(await new ModuleDiscoveryService().list(req.user, lang, pin));
});

app.use("/api/v1", apiRouter);
// Mount all feature routers (organizations / system / auth).
mountModules(app);

app.use(errorHandler);

// Boot-gate enforce (security-auth-bruteforce-hardening Turn 8): the server
// must be physically incapable of booting with undeclared custom routes.
// Runs after ALL wiring, before listen. The opt-out registry is the visible,
// shrinking census of the migration surface — every entry carries its reason.
enforceRouteGate(app, { optOuts: ROUTE_GATE_OPT_OUTS });

// Bind the port BEFORE any DB-dependent startup work so /health stays
// answerable even when Postgres is down (returns 503 + JSON, not a proxy 502).
// Set server.timeout to 5 minutes (300s) — this is a socket inactivity timeout
// that resets on every res.write(). SSE connections with 15s keep-alive never
// hit it. It only fires on zombie connections (no data for 5 min), allowing the
// server to reclaim resources. Never set to 0 (zombie accumulation).
// Bind host comes from the same platform policy as the US services
// (resolveHttpBindHost): 127.0.0.1 in dev, 0.0.0.0 under NODE_ENV=production.
// config_entries can't feed it — the bind must precede DB-dependent startup.
// ── Carrier inversion (arch adoption slice — user directive "usa più possibile
// la arch"): the SDK createHttpServer is the host of EVERYTHING — health,
// OpenTelemetry spans, and the internal-provenance gate in the BE-edge mode
// ("verify-if-present": unsigned browser traffic passes to its own auth chain,
// signed internal hops are verified, cleartext identity injection is rejected
// by construction). The composition order preserves the pre-inversion byte
// behavior: cors reflection first, the governed factory surface next, the
// legacy Express carrier last — a shrinking fallback that dies when the final
// router conversion lands.
const corsMiddleware = cors({ origin: true });
const server = await createHttpServer({
  port,
  serviceName: "lancelot",
  serviceVersion: BACKEND_VERSION,
  serviceUrl: `http://localhost:${port}`,
  internalProvenance: "verify-if-present",
  routeHandler: async (req, res, url) => {
    // cors reflection — invoked as a bare middleware outside Express; preflight
    // answers are terminated by the middleware itself (204 end).
    await new Promise<void>((resolve) => {
      corsMiddleware(req as never, res as never, () => resolve());
    });
    if (res.writableEnded) return true;
    // The governed factory surface — exact-match routes only; anything
    // unmatched falls through to the legacy carrier.
    if (await factoryRouteHandler(req, res, url)) return true;
    // Legacy Express fallback — the shrinking census of unconverted routers.
    // Express terminates every request it receives (its own 404/error chain),
    // so this is always the terminal handler.
    app(req as never, res as never);
    return true;
  },
});
logServiceStartup(`http://localhost:${port}`);
server.timeout = 300_000;

// Background startup tasks — MUST NOT prevent the server from starting.
// /health is public and unaffected; authenticated endpoints fail closed
// (503 from DB-unavailable errors, or 403 from empty role cache) until
// the role mappings are successfully loaded.
void runStartupTasks().catch((err) => {
  logger.error("background task failed", { tags: ["core"], error: err });
});

async function runStartupTasks(): Promise<void> {
  // Step -1 — DAL bootstrap BEFORE anything DB-touching (banner probe,
  // migrations, config loads). initDal() is once-only; getDal() fails fast
  // everywhere else.
  await initDal();
  await logPostgresBanner();
  // Step 0 — own-schema migrations BEFORE role mappings / auth config /
  // any other table read. Mode lives in public.config_entries.
  const { runModuleMigrations } = await import("./db/run-module-migrations.js");
  await runModuleMigrations();
  initAuthPorts();
  await refreshRoleMappings();
  await refreshAuthConfig();
  await initCacheFromConfig();
  await initPresenceStoreFromConfig();
  // Initialize the MCP module with the same auth ports used by authMiddleware.
  // This must run after initAuthPorts() so the ports are available.
  const ports = getAuthPorts();
  if (ports) {
    initMcpModule(ports);
  } else {
    logger.warn("MCP module not initialized — auth ports unavailable", { tags: ["core"] });
  }
  // Wave-4 certification mesh sync (arch-module-certification §11.5): the
  // lifecycle subscriber verifies brick-runtime certificates offline against
  // the mesh-derived KMS key. Fail-soft by construction — when the mesh is
  // unreachable the verifier degrades to unverifiable observe-mode verdicts
  // and the read-through re-sync self-heals at the first proof presented.
  const { syncCertificationMesh } = await import("./modules/system/certification-verifier.js");
  await syncCertificationMesh();
  await startServiceLifecycle();
}

/**
 * Initialize the Redis cache from `redis_url` in config_entries.
 * Runs after refreshAuthConfig() so the config is loaded.
 * Redis is mandatory — if redis_url is set but Redis is unreachable, retry
 * every 5s (same pattern as refreshRoleMappings and refreshAuthConfig).
 * The /health endpoint will return 503 (redis.ok=false) until the retry succeeds.
 */
async function initCacheFromConfig(): Promise<void> {
  try {
    const cfg = getAuthConfig();
    await initCache(cfg.redis_url, logger);
  } catch (err) {
    logger.warn(
      "initCache failed (Redis unavailable?). Retrying in 5s.",
      { tags: ["core"], error: err }
    );
    setTimeout(() => void initCacheFromConfig().catch(() => {}), 5000);
  }
}

/**
 * Initialize the Redis presence store from `redis_url` in config_entries.
 * Runs after refreshAuthConfig() so the config is loaded.
 * Redis is mandatory — if redis_url is set but Redis is unreachable, retry
 * every 5s (same pattern as refreshRoleMappings and refreshAuthConfig).
 */
async function initPresenceStoreFromConfig(): Promise<void> {
  try {
    const cfg = getAuthConfig();
    await initPresenceStore(cfg.redis_url, logger);
    // Start keyspace listener for presence expiry events (best-effort)
    if (cfg.redis_url) {
      try {
        stopKeyspaceListener = await startKeyspaceListener(cfg.redis_url, logger);
      } catch (err) {
        logger.warn("keyspace listener failed (best-effort):", { tags: ["core"], error: err });
      }
    }
    // NATS→Redis marker persister for service-owned entities (best-effort;
    // independent of Redis — it no-ops when the store is unavailable).
    try {
      startMarkerPersister(logger);
    } catch (err) {
      logger.warn("marker persister failed (best-effort):", { tags: ["core"], error: err });
    }
  } catch (err) {
    logger.warn(
      "initPresenceStore failed (Redis unavailable?). Retrying in 5s.",
      { tags: ["core"], error: err }
    );
    setTimeout(() => void initPresenceStoreFromConfig().catch(() => {}), 5000);
  }
}

async function logPostgresBanner(): Promise<void> {
  try {
    const { version } = await getDal().serverVersion();
    const versionMatch = version.match(/PostgreSQL\s+([\d.]+)/);
    const dbUrl = (process.env.DATABASE_URL ?? "localhost:5432").replace(/(:\/\/[^:/]+):[^@]+@/, "$1@");
    logModuleStartup("PostgreSQL", versionMatch?.[1], dbUrl);
  } catch (err) {
    logger.warn(
      "PostgreSQL connection failed. Retrying in 5s.",
      { tags: ["core"], error: err }
    );
    setTimeout(() => void logPostgresBanner().catch(() => {}), 5000);
  }
}

async function refreshRoleMappings(): Promise<void> {
  try {
    await loadRoleMappings();
  } catch (err) {
    logger.warn(
      "loadRoleMappings failed (database unavailable?). Retrying in 5s.",
      { tags: ["core"], error: err }
    );
    setTimeout(() => void refreshRoleMappings().catch(() => {}), 5000);
  }
}

async function refreshAuthConfig(): Promise<void> {
  try {
    const authConfig = await loadAuthConfig();
    logger.done(`Global configuration loaded — ${Object.keys(authConfig ?? {}).length} keys found (public.config_entries)`, { tags: ["core"] });
    logger.done("Auth settings resolved", { tags: ["core"] });
    // Telemetry/logging config lives in config_entries — init once DB is up.
    await initBackendTelemetry("lancelot", BACKEND_VERSION);
    await refreshSecurityRateLimitConfig();
    await refreshSecurityDetectionConfig();
    // The anti-regression anchor (security-lane TASK 25): bootstraps the
    // content version served in config.get — refreshed on every write and
    // on every broadcast-driven reload from here on.
    const { refreshConfigVersion } = await import("./modules/auth/config-version.js");
    await refreshConfigVersion();
  } catch (err) {
    logger.warn(
      "loadAuthConfig failed (database unavailable?). Retrying in 5s.",
      { tags: ["core"], error: err }
    );
    setTimeout(() => void refreshAuthConfig().catch(() => {}), 5000);
  }
}

/** One instance for the process — start() is interval-guarded, so
 * re-running the lifecycle after a NATS outage must not leak timers. */
const staleJob = new StaleDetectionJob();
/** Suppresses the nc.closed() re-arm during graceful shutdown. */
let serviceLifecycleStopping = false;
/** Dedup: nc.closed() is hooked once per live connection, not once per init pass. */
let natsCloseHooked: NatsConnection | null = null;

async function startServiceLifecycle(): Promise<void> {
  try {
    // nats_url lives in config_entries (seeded by patch
    // 20261022225000_seed_nats_url) — the env contract allows only
    // DATABASE_URL. Runs after initDal(); the row is
    // mandatory — missing config means a misconfigured system, not a default.
    // Fabric message-key provider BEFORE any governed publish — needs only the PG pool.
    await provisionSecretVault();
    await wireFabricKeyProvider();
    const natsEntry = await getConfigEntriesService().findByKey("nats_url");
    if (!natsEntry?.value) {
      throw new Error('config_entries row "nats_url" missing — run pnpm db:migrate');
    }
    const nc = await NatsClient.getConnection(String(natsEntry.value));
    // Permanent close (broker restart past the client's reconnect window)
    // cannot be revived by nats.js — re-run this whole init to reconnect,
    // re-enroll identity and re-subscribe every route. closed() resolves
    // only on permanent close, never during reconnect attempts.
    if (natsCloseHooked !== nc) {
      natsCloseHooked = nc;
      void nc.closed().then(() => {
        if (serviceLifecycleStopping) return;
        logger.warn("NATS connection closed permanently — re-running service lifecycle in 5s", {
          tags: ["nats"],
        });
        setTimeout(() => void startServiceLifecycle().catch(() => {}), 5000);
      });
    }
    // config.get — governed correlation-reply serving the shared config
    // (redis_url, telemetry) to microservices at boot and on config.changed.
    await subscribeSharedConfig(NatsClient, () => {
      const cfg = getAuthConfig();
      const version = getConfigVersion();
      return {
        redis_url: cfg.redis_url, telemetry: getTelemetryShared(),
        ...getSecurityRateLimitShared(), ...getSecurityDetectionShared(),
        ...(version !== null ? { config_version: version } : {}),
      };
    });
    // Multi-instance serve healing (security-lane TASK 25, ratifica A+D
    // 2026-12-29): every lancelot instance re-reads the database when any
    // config write lands anywhere in the fleet, so every in-memory snapshot
    // answering config.get converges within milliseconds of the write and
    // the shared queue can never serve stale content past one broadcast.
    // reloadCacheFromBroadcast never publishes — loop-free by construction
    // (the publish lives exclusively in the write path).
    await subscribeConfigChanged(NatsClient, async () => {
      try {
        await getConfigEntriesService().reloadCacheFromBroadcast();
        logger.done("config snapshot refreshed from broadcast", {
          tags: ["core"], config_version: getConfigVersion() ?? undefined,
        });
      } catch (err) {
        logger.warn("broadcast-driven config reload failed — keeping previous snapshot", {
          tags: ["core"], error: err instanceof Error ? err.message : String(err),
        });
      }
    });
    // Config-secret vault (arch-vault-kms V2) — post-NATS (rotation hint
    // subscription needs the broker), post-initCache (the mesh rendezvous is
    // Redis, and initCacheFromConfig ran in the startup tasks before this
    // lifecycle). Migration self-heals plaintext into custody at every boot.
    const { bootConfigVault } = await import("./modules/secrets/config-vault.js");
    await bootConfigVault();
    // Identity FIRST: internal routes serve shield-verified calls — every
    // NATS publish must already carry the BE's User-Agent identity.
    await enrollBackendIdentity();
    // Entity-event emission: governed svc writes publish
    // `events.api.<entity>.<uuid>` onto ENTITY_EVENTS from here on —
    // identity enrolled, NATS connected, stream ensured (idempotent;
    // also re-ensures on the reconnect-retry path).
    const { wireEntityEventEmission } = await import("@primebrick/sdk");
    await wireEntityEventEmission(getDal(), "api");
    // Registry self-enrollment SECOND: `system:api` audit writers resolve
    // through service_registry — without the platform row every such actor
    // is an unresolvable token (no display name, no record drill).
    await enrollServiceRegistryIdentity();
    const subscriber = new ServiceLifecycleSubscriber();
    await subscriber.start();
    await startInternalRequestRoutes();
    // Fabric message-key material vault (WP-A5): PG-owned rotating parte_B —
    // boot self-heals missing material, hourly cadence, 7-day physical window.
    await initSecretVault();
    // Partition/retention maintenance — the same SDK-mounted system job
    // the microservices get via createMicroservice (BE boots manually).
    // `api.partition_maintenance` mounts + materializes only when the
    // registry carries a maintained surface (@Partition / @AuditTrail /
    // @Retention); currentServiceCode resolves `api` from package name.
    const partitionJob = makePartitionMaintenanceJob(ENTITY_REGISTRY);
    if (partitionJob.needed) await mountPartitionMaintenanceJob(partitionJob);
    // Auth-events security sweep (spraying / distributed bruteforce) — same
    // SDK system-job shape: durable callable here, trigger materialized on
    // chancellor; lancelot executes because auth_events lives in public.
    await mountSecurityDetectionJob();
    // Sequence-revive twin — the api schema owns the builtin sequences
    // table; JH coordinates the schedule, the api service hosts the
    // executor (the algorithm lives once in dal-pg).
    const reviveJob = makeSequenceReviveJob();
    if (reviveJob.needed) await mountSequenceReviveJob(reviveJob);
    // Post-mounts re-enrollment: the callable census only exists now —
    // the BE never broadcasts service.register (it owns the registry), so
    // this row is the ONLY path chancellor's catalog can ever learn the
    // api callables from (cold census + negative-lookup re-fetch).
    await enrollServiceRegistryIdentity();
    // Docs-pack hash announcer (R.52): the BE never publishes
    // service.register, so its pack hash rides this dedicated subject —
    // the AI pulls on change only, never on a timer.
    const { startDocsPackAnnounce } = await import("./modules/docs-pack/docs-pack-announce.js");
    await startDocsPackAnnounce();
    staleJob.start();
  } catch (err) {
    logger.warn(
      "NATS connection failed (service lifecycle subscriber not started). Retrying in 5s.",
      { tags: ["core"], error: err }
    );
    setTimeout(() => void startServiceLifecycle().catch(() => {}), 5000);
  }
}

/**
 * Prime the BE's outbound identity: the BE never sends `service.register`
 * and no key material ever rides the wire — the User-Agent stamp
 * (name+version+runtime) is observability metadata for logs and traces,
 * trust itself is proof-of-possession. Delegates to `initBackendIdentity()`
 * which also primes the cached identity headers used by the proxy hot path.
 */
async function enrollBackendIdentity(): Promise<void> {
  await initBackendIdentity();
}

/**
 * Self-enroll the BE into public.service_registry (`code='api'`). The BE
 * never sends `service.register` — it owns the registry — but its own
 * audit writes stamp `system:api`, and the `system:<code>` convention
 * resolves through this table. Without the row every `system:api` actor
 * is an unresolvable token (no display name, no service.record drill).
 * Idempotent: re-asserted every boot, self-corrects drift.
 */
async function enrollServiceRegistryIdentity(): Promise<void> {
  const emits = apiEventEmissions();
  const endpoints: Record<string, unknown> = {
    events: { emits },
    entities: apiEndpointEntities(emits),
  };
  // Callable census rides along once the system-job mounts have recorded
  // their routes — same double-register doctrine as createMicroservice:
  // the first enrollment (pre-mounts) carries no key, the post-mounts
  // re-enrollment adds it and the drift corrector updates the row once.
  const callables = snapshotCallables();
  if (callables.length > 0) endpoints["callables"] = { callables };
  const outcome = await new ServiceRegistryService().enrollApiGatewayRow(
    detectPackageIdentity(),
    endpoints,
  );
  logger.info(`service_registry self-enrollment (api): ${outcome}`, { tags: ["core"] });
}

// --- Graceful shutdown --------------------------------------------------------
// Close the Redis cache connection on SIGTERM/SIGINT so the Redis client
// quits cleanly (avoids "QUIT" errors in Redis logs on abrupt process exit).

async function gracefulShutdown(): Promise<void> {
  serviceLifecycleStopping = true;
  // Notify all SSE clients that the server is shutting down
  try {
    serviceEventsBus.emit({
      id: `shutdown:${Date.now()}`,
      event: "error",
      data: { type: "server_shutdown", message: "Server is shutting down" },
    });
    serviceEventsBus.close();
  } catch {
    // Non-critical — SSE clients will reconnect to another instance
  }
  try {
    await closeCache();
  } catch (err) {
    logger.warn("closeCache failed:", { tags: ["core"], error: err });
  }
  try {
    await closePresenceStore();
  } catch (err) {
    logger.warn("closePresenceStore failed:", { tags: ["core"], error: err });
  }
  try {
    collaborationBusRegistry.closeAll();
  } catch (err) {
    logger.warn("collaborationBusRegistry.closeAll failed:", { tags: ["core"], error: err });
  }
  try {
    // Unsubscribe + disarm the NATS-not-connected retry — without this a
    // re-armed 5s timer would keep the subscriber alive past close.
    stopMarkerPersister();
  } catch (err) {
    logger.warn("stopMarkerPersister failed:", { tags: ["core"], error: err });
  }
  if (stopKeyspaceListener) {
    try {
      await stopKeyspaceListener();
    } catch (err) {
      logger.warn("keyspace listener stop failed:", { tags: ["core"], error: err });
    }
    stopKeyspaceListener = null;
  }
  try {
    await shutdownTelemetry();
  } catch (err) {
    logger.warn("shutdownTelemetry failed:", { tags: ["core"], error: err });
  }
  flushLogsSync();
}

process.on("SIGTERM", () => void gracefulShutdown().finally(() => process.exit(0)));
process.on("SIGINT", () => void gracefulShutdown().finally(() => process.exit(0)));
