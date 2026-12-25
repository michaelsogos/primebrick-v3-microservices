/**
 * Security detection config wiring — gateway owner side.
 *
 * The `security_mass_export_threshold` row lives in `system.config_entries`
 * (platform-owned, never a constant): the number is per-installation tuning
 * exactly like the rate-limit budgets — the ratified shape (R-D10,
 * arch-security-detection-alerting-breach-response). This module is the home
 * of every detection-config key, present and future (the closed detector set
 * grows: spraying, scraping cadence, … — each lands here, never a redesign).
 *
 *   - startup: `refreshSecurityDetectionConfig()` runs after the DAL is up
 *   - writes:  `ConfigEntriesService` reload re-runs it on every
 *              config_entries write (same hook as telemetry / rate-limit)
 *   - distribution: the module-level snapshot joins the `config.get` reply
 *              so every microservice's SharedConfig holder carries the row —
 *              hot-reloaded fleet-wide by the config.changed broadcast
 *
 * Missing/invalid rows are NOT a boot error: the SDK chokepoint fails open
 * with a structured `mass_export_config_unavailable` security event —
 * visible degradation, never silent. Rows are seeded by
 * db-meta/patches/<ts>_security_mass_export_config.sql.
 */

import { logger, setSharedConfig, getSharedConfig } from "@primebrick/sdk";
import { getConfigEntriesService } from "./services/config-entries.service.js";

export const SECURITY_DETECTION_KEYS = [
  "security_mass_export_threshold",
  "security_spraying_distinct_users_threshold",
  "security_spraying_window_minutes",
  "security_bruteforce_distinct_ips_threshold",
  "security_bruteforce_window_minutes",
  "security_anomaly_dedup_minutes",
] as const;

export interface SecurityDetectionRows {
  security_mass_export_threshold?: number;
  security_spraying_distinct_users_threshold?: number;
  security_spraying_window_minutes?: number;
  security_bruteforce_distinct_ips_threshold?: number;
  security_bruteforce_window_minutes?: number;
  /** bedivere intake cooldown — seeded here (platform config is single-home),
   *  consumed by the anomaly machine-door in bedivere via SharedConfig. */
  security_anomaly_dedup_minutes?: number;
}

/** Last rows successfully read — served on config.get and kept in the SDK holder. */
let cached: SecurityDetectionRows = {};

function num(value: string | null): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

async function readRowsFromDb(): Promise<SecurityDetectionRows> {
  const rows = await getConfigEntriesService().findByKeys(SECURITY_DETECTION_KEYS);
  const map = new Map<string, string | null>(rows.map((r) => [r.key, r.value]));
  return {
    security_mass_export_threshold: num(map.get("security_mass_export_threshold") ?? null),
    security_spraying_distinct_users_threshold: num(map.get("security_spraying_distinct_users_threshold") ?? null),
    security_spraying_window_minutes: num(map.get("security_spraying_window_minutes") ?? null),
    security_bruteforce_distinct_ips_threshold: num(map.get("security_bruteforce_distinct_ips_threshold") ?? null),
    security_bruteforce_window_minutes: num(map.get("security_bruteforce_window_minutes") ?? null),
    security_anomaly_dedup_minutes: num(map.get("security_anomaly_dedup_minutes") ?? null),
  };
}

/**
 * Fresh read straight from the DB — the batch detector sweep uses this
 * (never the in-memory holder): the census-registered `config.changed`
 * wipe debt means the holder can be empty exactly when a sweep fires.
 * Throws on DB failure — the sweep caller treats a config read failure
 * as sweep-aborting (visible in the job log, retried at the next fire).
 */
export async function readSecurityDetectionRowsFresh(): Promise<SecurityDetectionRows> {
  return readRowsFromDb();
}

/**
 * Reload the rows from DB and refresh BOTH the module snapshot (config.get
 * serving) and the SDK in-process holder. Best-effort: never throws — a DB
 * failure keeps the previous values.
 */
export async function refreshSecurityDetectionConfig(): Promise<void> {
  try {
    cached = await readRowsFromDb();
    setSharedConfig({ ...getSharedConfig(), ...cached });
  } catch (err) {
    logger.warn("security detection config reload failed — keeping previous values", {
      tags: ["security"],
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Snapshot served in the `config.get` reply to microservices. */
export function getSecurityDetectionShared(): SecurityDetectionRows {
  return cached;
}
