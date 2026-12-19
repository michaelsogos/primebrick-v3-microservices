/**
 * Health probe domain logic — extracted verbatim from index.ts during the
 * S2 migration (security-auth-bruteforce-hardening) so the route can be
 * declared in the factory table while index.ts keeps process concerns only.
 * Behavior is byte-identical: same checks, same parallelism, same 200/503
 * rule (core infra db/idp/redis/nats gates health; llm is informational).
 */

import { extJsonParse, NatsClient, logger, peekVaultSecrets, type HealthResponse } from "@primebrick/sdk";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { getDal } from "../../db/dal-gateway.js";
import { isDatabaseUnavailableError } from "../../http/api-errors.js";
import { getConfigEntriesService } from "../auth/services/config-entries.service.js";
import { getCachePort, getRedisHealth } from "../../cache/cache-port-holder.js";
import { ServiceRegistryService } from "./service-registry.service.js";

type HealthCheckResult = { ok: boolean; version?: string; type?: string; model?: string; error?: string };

export function readBackendVersion(): string {
  const here = dirname(fileURLToPath(import.meta.url)); // backend/src/modules/system
  const pkgPath = resolve(here, "../../..", "package.json");
  const pkg = extJsonParse(readFileSync(pkgPath, "utf-8")) as { version?: string };
  return pkg.version ?? "0.0.0";
}

const BACKEND_VERSION = readBackendVersion();

async function checkDb(): Promise<HealthCheckResult> {
  try {
    const dal = getDal();
    const { version } = await dal.serverVersion();
    // version() returns e.g. "PostgreSQL 18.0, compiled by Visual C++ ..."
    const versionMatch = version.match(/PostgreSQL\s+([\d.]+)/);
    return { ok: true, version: versionMatch?.[1] };
  } catch (e) {
    if (isDatabaseUnavailableError(e)) return { ok: false };
    return { ok: false };
  }
}

async function checkIdp(): Promise<HealthCheckResult> {
  try {
    // Closed-set env contract: no env fallbacks — IDP configuration lives in
    // config_entries only. A missing config is an honest "unhealthy", not a
    // fake default pointing at a wrong IDP.
    let casdoorEndpoint: string | undefined;
    let clientId: string | undefined;
    let clientSecret: string | undefined;
    let orgName = "admin";

    try {
      const dbConfig = await getConfigEntriesService().loadAuthConfigOnly();
      casdoorEndpoint = dbConfig.idp_endpoint || casdoorEndpoint;
      clientId = dbConfig.idp_client_id || clientId;
      // vault-first (arch-vault-kms V2): post-migration the config rows are
      // dead — secrets resolve from vault custody, same consumption pattern
      // as DomainAuthConfigPort. The db fallback serves only the pre-migration
      // transition window.
      clientSecret = peekVaultSecrets()?.get("idp_client_secret") || dbConfig.idp_client_secret || clientSecret;
      orgName = dbConfig.idp_organization || orgName;
    } catch (error) {
      logger.warn("Could not load IDP configuration from database:", { tags: ["core"], error: error });
    }

    if (!casdoorEndpoint || !clientId || !clientSecret) {
      return { ok: false, error: "idp config missing" };
    }

    // Call the correct version endpoint from Casdoor docs with authentication
    const url = new URL(`${casdoorEndpoint}/api/get-version-info`);
    url.searchParams.set("clientId", clientId);
    url.searchParams.set("clientSecret", clientSecret);

    const versionResponse = await fetch(url.toString(), {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
    });

    if (!versionResponse.ok) {
      logger.error("Version endpoint returned non-OK status", { tags: ["core", `${versionResponse.status}`] });
      return { ok: false };
    }

    const versionData = (await versionResponse.text().then((t) => extJsonParse<any>(t))) as {
      status?: string;
      msg?: string;
      data?: { version?: string; commitId?: string; commitOffset?: number };
    };
    return {
      ok: true,
      type: "Casdoor",
      version: versionData.data?.version || "unknown",
    };
  } catch (e) {
    logger.error(`Error:`, { tags: ["core"], error: (e as Error).message });
    return { ok: false };
  }
}

/**
 * Check Redis connectivity with an actual PING command.
 * Detects Redis going down AFTER startup (not just a null singleton check).
 * The version is cached at startup — no INFO query on every health probe.
 */
async function checkRedis(): Promise<HealthCheckResult> {
  const port = getCachePort();
  if (!port) return { ok: false, error: "Redis not configured" };
  try {
    const ok = await port.ping();
    if (!ok) return { ok: false, error: "Redis PING failed" };
    return { ok: true, version: getRedisHealth().version };
  } catch {
    return { ok: false, error: "Redis PING threw" };
  }
}

/**
 * Check NATS connectivity. Uses isConnected() (local check, no network round-trip).
 * The NATS client's built-in heartbeat/reconnection handles detecting actual
 * connectivity loss. Version is cached at startup from the INFO handshake.
 */
function checkNats(): HealthCheckResult {
  if (!NatsClient.isConnected()) return { ok: false, error: "NATS connection is not alive" };
  const version = NatsClient.getServerVersion() ?? undefined;
  return { ok: true, version };
}

/**
 * LLM health check — reads checks.llm from the AI microservice's public
 * /health probe (LLM connectivity + model + version for the version panel).
 * The shielded /api/v1/ai/health domain route is NOT usable here — it
 * requires client identity and 403s on unauthenticated probes.
 *
 * The AI microservice must be registered in service_registry with code='ai'.
 * If the AI microservice is not registered or not running, the LLM check
 * returns ok:false (the BE itself stays healthy — LLM is optional infra).
 */
async function checkLlm(): Promise<HealthCheckResult> {
  try {
    const service = await new ServiceRegistryService().findByCode("ai");
    if (!service || !service.base_url) {
      return { ok: false, error: "AI microservice not registered in service_registry" };
    }

    // Public system probe (api-path-conventions: /health is always public,
    // no client identity — mounted before the shield gate in the SDK).
    // checks.llm carries { ok, model?, version?, error? } from the ai
    // service's customHealthChecks.
    const healthUrl = `${service.base_url}/health`;
    // Bounded at 2.5s: the ai service is local — when healthy it answers in
    // ms; the budget only burns while IT waits on its own upstream LLM probe.
    // LLM must never gate the /health latency of the whole API.
    const res = await fetch(healthUrl, { signal: AbortSignal.timeout(2500) });
    if (!res.ok && res.status !== 503) {
      return { ok: false, error: `AI microservice health failed: HTTP ${res.status}` };
    }

    const json = (await res.text().then((t) => extJsonParse<any>(t))) as {
      ok: boolean;
      checks?: { llm?: { ok: boolean; model?: string; version?: string; error?: string } };
    };

    if (!json.checks?.llm) {
      return { ok: false, error: "AI microservice did not return LLM health info" };
    }
    const llmCheck = json.checks.llm;

    return {
      ok: llmCheck.ok,
      model: llmCheck.model,
      version: llmCheck.version,
      ...(llmCheck.ok ? {} : { error: llmCheck.error ?? "LLM check failed" }),
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "LLM check error" };
  }
}

export async function healthPayload(): Promise<HealthResponse> {
  // Parallel: /health latency is bounded by the SLOWEST check, not the sum —
  // the informational llm probe must not stack its wait on the critical path.
  const [db, idp, redis, llm] = await Promise.all([checkDb(), checkIdp(), checkRedis(), checkLlm()]);
  const checks: Record<string, HealthCheckResult> = {
    db,
    idp,
    redis,
    nats: checkNats(),
    // LLM is optional infrastructure — included for the version panel but
    // does NOT affect the overall health status (BE stays 200 even if LLM is down).
    llm,
  };
  // Only core infra (db, idp, redis, nats) determines overall health.
  // LLM is reported but does not cause 503.
  const isHealthy = ["db", "idp", "redis", "nats"].every((k) => checks[k].ok);
  return {
    ok: isHealthy,
    service: "primebrick-api",
    version: BACKEND_VERSION,
    url: `http://localhost:3001`,
    checks,
  };
}
