/**
 * ory-config.ts — lancelot-local Ory engine configuration (E2.1,
 * iam-ory-replaces-casdoor.md).
 *
 * Reads the ADDITIVE config_entries rows (`auth_engine` + `ory_*`). The rows
 * are new keys unknown to pre-migration code — coexistence by construction:
 * every lancelot running the old engine ignores them, only an ory-aware build
 * honors them. When `auth_engine` is absent or not 'ory' the loader returns
 * null and every ory code path stays inert.
 *
 * Fail-loud doctrine: engine=ory with any ory key missing or empty throws —
 * never a silent default, never a fabricated endpoint.
 *
 * Config entries are read through the owning service (its list is cached —
 * LIST_CACHE_KEY 5min — so the read-through cost on hot paths is the reduce,
 * never the query).
 */

import { getConfigEntriesService } from "../config-entries.service.js";

export interface OryConfig {
  hydra_public_url: string;
  hydra_admin_url: string;
  kratos_public_url: string;
  kratos_admin_url: string;
  login_client_id: string;
  login_client_secret: string;
  login_redirect_uri: string;
}

const REQUIRED_KEYS = [
  "ory_hydra_public_url",
  "ory_hydra_admin_url",
  "ory_kratos_public_url",
  "ory_kratos_admin_url",
  "ory_login_client_id",
  "ory_login_client_secret",
  "ory_login_redirect_uri",
] as const;

/** True when the deployment engine selection is the ory chain. */
export async function isOryEngine(): Promise<boolean> {
  const rows = await getConfigEntriesService().findAll();
  const engine = rows.find((r) => r.key === "auth_engine")?.value;
  return engine === "ory";
}

/**
 * Load the ory endpoint/client config, or null when the engine is not ory.
 * Throws when the engine IS ory but the config family is incomplete — a
 * half-configured engine must never half-authenticate anyone.
 */
export async function getOryConfig(): Promise<OryConfig | null> {
  const rows = await getConfigEntriesService().findAll();
  const settings = rows.reduce((acc, row) => {
    acc[row.key] = row.value ?? null;
    return acc;
  }, {} as Record<string, string | null>);

  if (settings.auth_engine !== "ory") return null;

  const missing = REQUIRED_KEYS.filter((k) => !settings[k]);
  if (missing.length) {
    throw new Error(`[auth/ory] engine=ory but config incomplete — missing: ${missing.join(", ")}`);
  }

  return {
    hydra_public_url: settings.ory_hydra_public_url!,
    hydra_admin_url: settings.ory_hydra_admin_url!,
    kratos_public_url: settings.ory_kratos_public_url!,
    kratos_admin_url: settings.ory_kratos_admin_url!,
    login_client_id: settings.ory_login_client_id!,
    login_client_secret: settings.ory_login_client_secret!,
    login_redirect_uri: settings.ory_login_redirect_uri!,
  };
}
