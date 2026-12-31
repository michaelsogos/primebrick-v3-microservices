/**
 * Telemetry config — BE-owned single point of configuration.
 *
 * The `config_entries` rows (`telemetry_enabled`, `otel_*`, `log_*`) are
 * read from the DB and:
 *   - applied locally (initTelemetry / restartTelemetry / setLogOptions)
 *   - distributed to microservices via SharedConfig.telemetry (NATS
 *     `config.get` reply) — see index.ts subscribeSharedConfig
 *   - pushed on change: writes to config_entries call
 *     `applyTelemetryConfigFromDb()` (from ConfigEntriesService.reloadCache),
 *     which reloads, restarts the pipeline in-process, and broadcasts
 *     `config.changed` so all microservices re-apply without restarts.
 */

import {
  initTelemetry,
  restartTelemetry,
  setLogOptions,
  logger,
  extJsonParse,
  NatsClient,
  CONFIG_CHANGED_SUBJECT,
  type TelemetrySharedConfig,
  type TelemetryConfig,
} from "@primebrick/sdk";
import { field, Filter, Project } from "@primebrick/dal-pg";
import {dalInfra} from "../db/dal-gateway.js";
import { ConfigEntryEntity } from "../modules/auth/config_entry_entity.js";

const TELEMETRY_KEYS = [
  "telemetry_enabled",
  "otel_exporter_otlp_endpoint",
  "otel_exporter_otlp_headers",
  "otel_traces_sampler",
  "otel_traces_sampler_arg",
  "log_format",
  "log_level",
  "telemetry_capture_payloads",
  "telemetry_capture_payload_cap_bytes",
] as const;

let cached: TelemetrySharedConfig = { enabled: false };
let serviceName = "lancelot";
let serviceVersion = "0.0.0";

function parseJsonObject(raw: string | null): Record<string, string> | undefined {
  if (!raw) return undefined;
  try {
    const parsed = extJsonParse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {
    // invalid JSON — ignore, treated as unset
  }
  return undefined;
}

async function readTelemetryFromDb(): Promise<TelemetrySharedConfig> {
  const rows = (await dalInfra().findAll(
    ConfigEntryEntity,
    [
      Project.field(field(ConfigEntryEntity, "key")),
      Project.field(field(ConfigEntryEntity, "value")),
    ],
    {
      filters: [Filter.fieldValue(field(ConfigEntryEntity, "key"), "IN", [...TELEMETRY_KEYS])],
    },
  )) as { key: string; value: string | null }[];
  const map = new Map<string, string | null>(rows.map((r) => [r.key, r.value]));
  const get = (k: string): string | null => map.get(k) ?? null;

  const samplerRaw = get("otel_traces_sampler");
  const sampler: TelemetrySharedConfig["sampler"] =
    samplerRaw === "always_off" || samplerRaw === "traceidratio" ? samplerRaw : "always_on";
  const samplerArgRaw = get("otel_traces_sampler_arg");
  const samplerArg = samplerArgRaw !== null ? Number(samplerArgRaw) : undefined;
  const logFormatRaw = get("log_format");
  const logLevelRaw = get("log_level");

  return {
    enabled: get("telemetry_enabled") === "true",
    otlp_endpoint: get("otel_exporter_otlp_endpoint") ?? undefined,
    otlp_headers: parseJsonObject(get("otel_exporter_otlp_headers")),
    sampler,
    sampler_arg: samplerArg !== undefined && Number.isFinite(samplerArg) ? samplerArg : undefined,
    log_format: logFormatRaw === "json" ? "json" : "pretty",
    log_level:
      logLevelRaw === "debug" || logLevelRaw === "warn" || logLevelRaw === "error"
        ? logLevelRaw
        : "info",
    capture_payloads: get("telemetry_capture_payloads") !== "false",
    capture_payload_cap_bytes: (() => {
      const raw = get("telemetry_capture_payload_cap_bytes");
      const n = raw !== null ? Number(raw) : undefined;
      return n !== undefined && Number.isFinite(n) && n > 0 ? n : undefined;
    })(),
  };
}

function toTelemetryConfig(t: TelemetrySharedConfig): TelemetryConfig {
  return {
    enabled: t.enabled ?? false,
    otlp_endpoint: t.otlp_endpoint,
    otlp_headers: t.otlp_headers,
    sampler: t.sampler,
    sampler_arg: t.sampler_arg,
    capture_payloads: t.capture_payloads,
    capture_payload_cap_bytes: t.capture_payload_cap_bytes,
  };
}

function applyLogOptions(t: TelemetrySharedConfig): void {
  // Logger identity stays package.json-derived (SDK logger.ts) — never
  // override `service` or the tag would flip when telemetry is applied.
  setLogOptions({ level: t.log_level, format: t.log_format });
}

/** SharedConfig.telemetry payload served to microservices via config.get. */
export function getTelemetryShared(): TelemetrySharedConfig {
  return cached;
}

/** Called once at startup (after pool + config are available). */
export async function initBackendTelemetry(name: string, version: string): Promise<void> {
  serviceName = name;
  serviceVersion = version;
  try {
    cached = await readTelemetryFromDb();
  } catch (err) {
    logger.warn("failed to read config_entries — telemetry disabled", { tags: ["telemetry"],
      error: err instanceof Error ? err.message : String(err),
    });
    cached = { enabled: false };
  }
  applyLogOptions(cached);
  await initTelemetry(toTelemetryConfig(cached), serviceName, serviceVersion);
}

/**
 * Pure refresh — reloads the telemetry rows, restarts the OTel pipeline
 * in-process, applies logger options. Best-effort: never throws.
 *
 * The `config.changed` broadcast does NOT live here anymore (security-lane
 * TASK 25): it was inside this function until the multi-instance serve
 * divergence proved the anatomy broken — any refresh triggered BY a
 * broadcast would re-publish and amplify into a storm. The publish is a
 * write-event concern and lives exclusively in the write path
 * (ConfigEntriesService.reloadCache → publishConfigChanged), so a
 * broadcast-driven reload can never emit another broadcast by construction.
 */
export async function applyTelemetryConfigFromDb(): Promise<void> {
  try {
    cached = await readTelemetryFromDb();
  } catch (err) {
    logger.error("failed to reload config — keeping previous telemetry config", { tags: ["telemetry"],
      error: err instanceof Error ? err.message : String(err),
    });
    return;
  }
  applyLogOptions(cached);
  await restartTelemetry(toTelemetryConfig(cached), serviceName, serviceVersion);
}

/**
 * The ONE publish door for `config.changed` — called only from the write
 * path, never from refresh logic. Carries the content version of the write
 * (epoch ms of max(updated_at)) so consumers know the convergence target
 * when the serve-side lottery answers stale. Best-effort: never throws.
 */
export async function publishConfigChanged(configVersion: number | null): Promise<void> {
  try {
    await NatsClient.publishEphemeralLossy(CONFIG_CHANGED_SUBJECT, {
      keys: [...TELEMETRY_KEYS],
      ...(configVersion !== null ? { config_version: configVersion } : {}),
    });
  } catch (err) {
    logger.warn("config.changed broadcast failed (NATS down?)", { tags: ["telemetry"],
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
