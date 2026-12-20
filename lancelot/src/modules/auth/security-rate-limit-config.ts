/**
 * Security rate-limit config wiring — BE owner side.
 *
 * The 9 `security_rate_limit_*` rows live in `config_entries` (BE-owned,
 * never constants). The SDK factory chain reads them through the SDK
 * in-process `SharedConfig` holder (`readSecurityRateLimitConfig` →
 * `getSharedConfig()`), re-read on EVERY request — so refreshing the holder
 * is all the hot-reload wiring the BE needs:
 *
 *   - startup: `refreshSecurityRateLimitConfig()` runs after the DAL is up
 *   - writes:  `ConfigEntriesService.reloadCache()` re-runs it on every
 *              config_entries write (same hook as telemetry)
 *   - distribution: the module-level snapshot joins the `config.get` reply
 *              so microservices receive the same rows (E6 unified-by-construction)
 *
 * Missing/invalid rows are NOT a boot error: the SDK fails open with a
 * structured `rate_limit_config_unavailable` security event — visible
 * degradation, never silent. Rows are seeded by
 * db-meta/patches/20270103090000_security_rate_limit_config.sql.
 */

import { field, Filter, Project } from "@primebrick/dal-pg";
import { extJsonParse, logger, setSharedConfig, getSharedConfig } from "@primebrick/sdk";
import { getDal } from "../../db/dal-gateway.js";
import { ConfigEntryEntity } from "./config_entry_entity.js";

export const SECURITY_RATE_LIMIT_KEYS = [
  "security_rate_limit_auth_public_user_points",
  "security_rate_limit_auth_public_user_duration_sec",
  "security_rate_limit_auth_public_user_block_sec",
  "security_rate_limit_auth_public_ip_points",
  "security_rate_limit_auth_public_ip_duration_sec",
  "security_rate_limit_ip_escalation_steps_sec",
  "security_rate_limit_ip_escalation_reset_sec",
  "security_rate_limit_behind_reverse_proxy",
  "security_rate_limit_trusted_proxies",
] as const;

export interface SecurityRateLimitRows {
  security_rate_limit_auth_public_user_points?: number;
  security_rate_limit_auth_public_user_duration_sec?: number;
  security_rate_limit_auth_public_user_block_sec?: number;
  security_rate_limit_auth_public_ip_points?: number;
  security_rate_limit_auth_public_ip_duration_sec?: number;
  security_rate_limit_ip_escalation_steps_sec?: number[];
  security_rate_limit_ip_escalation_reset_sec?: number;
  security_rate_limit_behind_reverse_proxy?: boolean;
  security_rate_limit_trusted_proxies?: string;
}

/** Last rows successfully read — served on config.get and kept in the SDK holder. */
let cached: SecurityRateLimitRows = {};

function num(value: string | null): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function bool(value: string | null): boolean | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  return value === "true";
}

function jsonNumArray(value: string | null): number[] | undefined {
  if (!value) return undefined;
  try {
    const parsed = extJsonParse(value) as unknown;
    if (Array.isArray(parsed) && parsed.every((n) => typeof n === "number" || typeof n === "bigint")) {
      return parsed.map((n) => Number(n));
    }
  } catch {
    /* invalid — treated as missing, SDK fails open visibly */
  }
  return undefined;
}

async function readRowsFromDb(): Promise<SecurityRateLimitRows> {
  const rows = (await getDal().findAll(
    ConfigEntryEntity,
    [Project.field(field(ConfigEntryEntity, "key")), Project.field(field(ConfigEntryEntity, "value"))],
    { filters: [Filter.fieldValue(field(ConfigEntryEntity, "key"), "IN", [...SECURITY_RATE_LIMIT_KEYS])] },
  )) as { key: string; value: string | null }[];
  const map = new Map<string, string | null>(rows.map((r) => [r.key, r.value]));
  const get = (k: string): string | null => map.get(k) ?? null;
  return {
    security_rate_limit_auth_public_user_points: num(get("security_rate_limit_auth_public_user_points")),
    security_rate_limit_auth_public_user_duration_sec: num(get("security_rate_limit_auth_public_user_duration_sec")),
    security_rate_limit_auth_public_user_block_sec: num(get("security_rate_limit_auth_public_user_block_sec")),
    security_rate_limit_auth_public_ip_points: num(get("security_rate_limit_auth_public_ip_points")),
    security_rate_limit_auth_public_ip_duration_sec: num(get("security_rate_limit_auth_public_ip_duration_sec")),
    security_rate_limit_ip_escalation_steps_sec: jsonNumArray(get("security_rate_limit_ip_escalation_steps_sec")),
    security_rate_limit_ip_escalation_reset_sec: num(get("security_rate_limit_ip_escalation_reset_sec")),
    security_rate_limit_behind_reverse_proxy: bool(get("security_rate_limit_behind_reverse_proxy")),
    security_rate_limit_trusted_proxies: get("security_rate_limit_trusted_proxies") ?? undefined,
  };
}

/**
 * Reload the rows from DB and refresh BOTH the module snapshot (config.get
 * serving) and the SDK in-process holder (the factory chain reads it on
 * every request). Best-effort: never throws — a DB failure keeps the
 * previous values.
 */
export async function refreshSecurityRateLimitConfig(): Promise<void> {
  try {
    cached = await readRowsFromDb();
    setSharedConfig({ ...getSharedConfig(), ...cached });
  } catch (err) {
    logger.warn("security rate-limit config reload failed — keeping previous values", {
      tags: ["security"],
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Snapshot served in the `config.get` reply to microservices. */
export function getSecurityRateLimitShared(): SecurityRateLimitRows {
  return cached;
}
