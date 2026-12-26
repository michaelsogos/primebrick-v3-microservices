/**
 * vault-custody-probe — the ONE sanctioned cross-service SQL seam in
 * lancelot (arch-vault-kms V3, design D-V3-3): an existence-only probe on
 * `avalon.vault_entries`. No governed door exists for cross-service reads
 * BY DESIGN — module segregation forbids synthesizing the entity — so the
 * custody check is deliberately minimal infrastructure SQL: existence,
 * never content. Exempted file-scoped in .devin/check-standards.json.
 */

import { getPool } from "./dal-gateway.js";

/** True when `key` already exists in the vault — fail-open false on
 *  infrastructure errors (the guard is operator-mistake protection,
 *  never a boot-critical security boundary). */
export async function vaultHasKey(key: string): Promise<boolean> {
  try {
    const res = await getPool().query(
      "select 1 from avalon.vault_entries where key = $1 limit 1",
      [key],
    );
    return (res.rowCount ?? 0) > 0;
  } catch {
    return false;
  }
}
