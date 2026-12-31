/**
 * mesh-anchor-probe — the ONE sanctioned SQL seam feeding the sdk mesh-sync
 * helpers (anchorExistsPg/maxAnchorGenerationPg) in lancelot. Those helpers
 * are authored in the sdk around an injected executor BY DESIGN: the queries
 * are fixed metadata-only probes of `galahad.root_anchor` (existence and max
 * generation — never content, never domain rows), and no governed entity
 * door exists for them because the anchor table is kms-custody infrastructure,
 * not a domain entity. Mirroring vault-custody-probe: deliberately minimal
 * infrastructure SQL. Exempted file-scoped in .devin/check-standards.json.
 */

import { getPool } from "./dal-gateway.js";

/** Execute one metadata-only mesh-anchor probe. The helpers own the SQL
 *  text (they live in the sdk, versioned with the mesh format); this seam
 *  owns nothing but the pool custody. */
export async function executeMeshAnchorProbe(sql: string, params: unknown[]): Promise<{ rows: unknown[] }> {
  const r = await getPool().query(sql, params);
  return { rows: r.rows as unknown[] };
}
