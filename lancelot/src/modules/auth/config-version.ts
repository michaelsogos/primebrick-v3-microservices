/**
 * Config content version — the anti-regression anchor of the config
 * distribution (security-lane TASK 25, ratifica A+D 2026-12-29).
 *
 * The version is `max(updated_at)` over `system.config_entries` in epoch
 * milliseconds. Properties that make it the right content-version:
 *   - CONTENT-derived, never wall-clock: a stale replica reloading late
 *     cannot forge a newer version than the truth it carries — the version
 *     is a pure function of the database state it was read from;
 *   - single clock (the database's own), so no cross-instance skew;
 *   - monotone across writes: every write bumps the max, including writes
 *     to unrelated keys — conservative by design, because the served
 *     snapshot is total-replacement and any write can change any family.
 *
 * The value is computed at refresh time and held in-process, then served
 * in the `config.get` reply (`config_version`) and carried by the
 * `config.changed` broadcast. Consumers reject snapshots older than their
 * applied baseline — the multi-instance serve divergence can no longer
 * regress a brick.
 */

import { logger } from "@primebrick/sdk";
import { getPool } from "../../db/dal-gateway.js";

let cachedVersion: number | null = null;

/**
 * Recompute the version from the database. Best-effort: on failure the
 * previous value is kept (a transient DB error must not erase the
 * anti-regression anchor from the served snapshots).
 */
// standards-exempt: getPool — governed seam for non-entity infrastructure SQL: the version is an aggregate over the whole config surface, never entity access
export async function refreshConfigVersion(): Promise<void> {
  try {
    // standards-exempt: getPool — governed seam for non-entity infrastructure SQL: the version is an aggregate over the whole config surface, never entity access
    const res = await getPool().query(
      "SELECT floor(extract(epoch from max(updated_at)) * 1000)::bigint AS v FROM system.config_entries",
    );
    const raw = res.rows?.[0]?.v;
    if (raw !== null && raw !== undefined) {
      cachedVersion = Number(raw);
    }
  } catch (err) {
    logger.warn("config version reload failed — keeping previous value", {
      tags: ["auth"],
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** The last computed content version — served in config.get and broadcast. */
export function getConfigVersion(): number | null {
  return cachedVersion;
}
