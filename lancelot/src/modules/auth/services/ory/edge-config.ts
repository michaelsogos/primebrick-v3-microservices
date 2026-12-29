/**
 * edge-config.ts — lancelot-local frontier configuration (E3.1,
 * iam-ory-replaces-casdoor.md, contract iam-edge-lancelot-contract.md).
 *
 * The frontier deployment fact: when an edge (oathkeeper today, any OIDC-pure
 * frontier tomorrow — R-IAM-3) stands in front of lancelot, these rows exist
 * and Lancelot validates ONLY the edge attestation (R-IAM-1 — never user
 * tokens). When the rows are absent the deployment has no frontier and the
 * interim validation paths apply unchanged — the transition is purely
 * config-driven, exactly like the engine flip.
 *
 * Key distribution is mesh-distributed (contract :44 — measured 2026-12-29:
 * oathkeeper hosts no jwks endpoint, so the well-known shape is impossible
 * without third-party hosting): the PUBLIC JWKS rides a config row, the
 * private key never leaves the edge volume. Rotation = row rewrite.
 *
 * Fail-loud doctrine: a half-configured frontier (one row present, the other
 * missing, or unparsable jwks) throws — never half-validates anyone.
 */

import { getConfigEntriesService } from "../config-entries.service.js";

export interface EdgeConfig {
  /** The attestation issuer byte-exact (iss claim validation). */
  issuer_url: string;
  /** The public JWKS as inline JSON ({keys:[...]}) — public members only. */
  jwks: { keys: Array<Record<string, unknown>> };
}

export async function getEdgeConfig(): Promise<EdgeConfig | null> {
  const rows = await getConfigEntriesService().findAll();
  const settings = rows.reduce((acc, row) => {
    acc[row.key] = row.value ?? null;
    return acc;
  }, {} as Record<string, string | null>);

  const issuer = settings.edge_issuer_url;
  const jwksRaw = settings.edge_jwks;

  if (!issuer && !jwksRaw) return null;

  if (!issuer || !jwksRaw) {
    throw new Error(
      `[auth/edge] frontier half-configured — edge_issuer_url ${issuer ? "present" : "MISSING"}, edge_jwks ${jwksRaw ? "present" : "MISSING"}`,
    );
  }

  let jwks: { keys: Array<Record<string, unknown>> };
  try {
    jwks = JSON.parse(jwksRaw);
  } catch {
    throw new Error("[auth/edge] edge_jwks is not valid JSON — frontier cannot validate");
  }
  if (!Array.isArray(jwks.keys) || jwks.keys.length === 0) {
    throw new Error("[auth/edge] edge_jwks carries no keys — frontier cannot validate");
  }

  return { issuer_url: issuer, jwks };
}
