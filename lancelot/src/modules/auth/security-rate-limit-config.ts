/**
 * Security rate-limit config wiring — lancelot owner side.
 *
 * The `security_rate_limit_*` rows live in `system.config_entries` (platform-owned,
 * never constants). The SDK factory chain reads them through the SDK
 * in-process `SharedConfig` holder (`readSecurityRateLimitConfig` →
 * `getSharedConfig()`), re-read on EVERY request — so refreshing the holder
 * is all the hot-reload wiring lancelot needs:
 *
 *   - startup: `refreshSecurityRateLimitConfig()` runs after the DAL is up
 *   - writes:  `ConfigEntriesService.reloadCache()` re-runs it on every
 *              config_entries write (same hook as telemetry)
 *   - distribution: the module-level snapshot joins the `config.get` reply
 *              so microservices receive the same rows (E6 unified-by-construction)
 *
 * The key families (Surface-2 per-class design, security-auth-bruteforce-hardening):
 *   - auth-public: the 9 login-surface rows (user+ip buckets, escalation, proxy trust)
 *   - authed:      per-user class budget + `security_rate_limit_authed_enforce` bool
 *   - internal:    per-api-key class budget + enforce bool (system keys never counted)
 *   - webhook:     user+ip buckets mirroring auth-public values, own rows, enforce bool
 *   - route overrides: dynamic `security_rate_limit_route_<key>_*` triplets,
 *              keyed by the declaring route's `traffic.limit_key` — names are
 *              not known at boot, read by prefix and passed through raw so the
 *              SDK composes the lookup per route.
 * Every class carries its own enforce bool: counting/logging is always on,
 * `false` = shadow (would-block events, never a 429), `true` = enforcement.
 *
 * Missing/invalid rows are NOT a boot error: the SDK fails open with a
 * structured `rate_limit_config_unavailable` security event — visible
 * degradation, never silent. Rows are seeded by
 * db-meta/patches/20270103090000_security_rate_limit_config.sql (auth-public)
 * and db-meta/patches/20270109090000_security_rate_limit_surface2_config.sql
 * (authed/internal/webhook — provisional shadow values).
 */

import { extJsonParse, logger, setSharedConfig, getSharedConfig } from "@primebrick/sdk";
import { getConfigEntriesService } from "./services/config-entries.service.js";

/** Prefix of the dynamic route-override rows — `security_rate_limit_route_<key>_*`. */
export const ROUTE_OVERRIDE_KEY_PREFIX = "security_rate_limit_route_";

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
  "security_rate_limit_authed_user_points",
  "security_rate_limit_authed_user_duration_sec",
  "security_rate_limit_authed_user_block_sec",
  "security_rate_limit_authed_enforce",
  "security_rate_limit_internal_key_points",
  "security_rate_limit_internal_key_duration_sec",
  "security_rate_limit_internal_key_block_sec",
  "security_rate_limit_internal_enforce",
  "security_rate_limit_webhook_user_points",
  "security_rate_limit_webhook_user_duration_sec",
  "security_rate_limit_webhook_user_block_sec",
  "security_rate_limit_webhook_ip_points",
  "security_rate_limit_webhook_ip_duration_sec",
  "security_rate_limit_webhook_enforce",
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
  security_rate_limit_authed_user_points?: number;
  security_rate_limit_authed_user_duration_sec?: number;
  security_rate_limit_authed_user_block_sec?: number;
  security_rate_limit_authed_enforce?: boolean;
  security_rate_limit_internal_key_points?: number;
  security_rate_limit_internal_key_duration_sec?: number;
  security_rate_limit_internal_key_block_sec?: number;
  security_rate_limit_internal_enforce?: boolean;
  security_rate_limit_webhook_user_points?: number;
  security_rate_limit_webhook_user_duration_sec?: number;
  security_rate_limit_webhook_user_block_sec?: number;
  security_rate_limit_webhook_ip_points?: number;
  security_rate_limit_webhook_ip_duration_sec?: number;
  security_rate_limit_webhook_enforce?: boolean;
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

/** Static keys whose values parse as plain numbers. */
const NUMERIC_KEYS = [
  "security_rate_limit_auth_public_user_points",
  "security_rate_limit_auth_public_user_duration_sec",
  "security_rate_limit_auth_public_user_block_sec",
  "security_rate_limit_auth_public_ip_points",
  "security_rate_limit_auth_public_ip_duration_sec",
  "security_rate_limit_ip_escalation_reset_sec",
  "security_rate_limit_authed_user_points",
  "security_rate_limit_authed_user_duration_sec",
  "security_rate_limit_authed_user_block_sec",
  "security_rate_limit_internal_key_points",
  "security_rate_limit_internal_key_duration_sec",
  "security_rate_limit_internal_key_block_sec",
  "security_rate_limit_webhook_user_points",
  "security_rate_limit_webhook_user_duration_sec",
  "security_rate_limit_webhook_user_block_sec",
  "security_rate_limit_webhook_ip_points",
  "security_rate_limit_webhook_ip_duration_sec",
] as const;

/** Static keys whose values parse as booleans — only the literal 'true' is true. */
const BOOLEAN_KEYS = [
  "security_rate_limit_behind_reverse_proxy",
  "security_rate_limit_authed_enforce",
  "security_rate_limit_internal_enforce",
  "security_rate_limit_webhook_enforce",
] as const;

/**
 * Pure rows→snapshot mapping — the whole distribution contract in one place.
 *
 * `rows` are the static-family rows (exact key match), `routeRows` the dynamic
 * route-override rows (prefix read). Rules:
 *  - numeric/boolean/json keys parse to their types; invalid values are absent
 *  - absent rows yield absent keys — never null, so downstream fail-open
 *    stays distinguishable from a real zero
 *  - route-override rows pass through under their exact dynamic key, numbers
 *    only — the SDK composes `security_rate_limit_route_<key>_points` lookups
 *    per route; anything outside the prefix perimeter never passes
 */
export function mapSecurityRateLimitRows(
  rows: { key: string; value: string | null }[],
  routeRows: { key: string; value: string | null }[],
): SecurityRateLimitRows {
  const map = new Map<string, string | null>(rows.map((r) => [r.key, r.value]));
  const out: Record<string, unknown> = {};
  for (const key of NUMERIC_KEYS) {
    const v = num(map.get(key) ?? null);
    if (v !== undefined) out[key] = v;
  }
  for (const key of BOOLEAN_KEYS) {
    const v = bool(map.get(key) ?? null);
    if (v !== undefined) out[key] = v;
  }
  const escalation = jsonNumArray(map.get("security_rate_limit_ip_escalation_steps_sec") ?? null);
  if (escalation !== undefined) out["security_rate_limit_ip_escalation_steps_sec"] = escalation;
  // trusted_proxies: the empty string is a VALID value (no trusted proxies) —
  // only a missing row yields a missing key. Dropping '' would throw in the
  // SDK reader (`must be a string`) and fail the whole auth-public class open
  // — measured live 2026-12-27: login enforcement down, 7×401 zero 429.
  const proxies = map.get("security_rate_limit_trusted_proxies");
  if (proxies !== null && proxies !== undefined) out["security_rate_limit_trusted_proxies"] = proxies;
  for (const row of routeRows) {
    if (!row.key.startsWith(ROUTE_OVERRIDE_KEY_PREFIX)) continue;
    const v = num(row.value);
    if (v !== undefined) out[row.key] = v;
  }
  return out as SecurityRateLimitRows;
}

async function readRowsFromDb(): Promise<SecurityRateLimitRows> {
  const svc = getConfigEntriesService();
  const [staticRows, routeRows] = await Promise.all([
    svc.findByKeys(SECURITY_RATE_LIMIT_KEYS),
    svc.findByKeyPrefix(ROUTE_OVERRIDE_KEY_PREFIX),
  ]);
  return mapSecurityRateLimitRows(staticRows, routeRows);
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
