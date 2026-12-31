/**
 * hydra-admin — the platform's administrative client for the Ory Hydra
 * token plane (E4 casdoor retirement, W2).
 *
 * Measured mechanics (probes 2026-01-02, ledgered in iam-casdoor-retirement):
 * hydra access tokens are self-standing — deleting the LOGIN session does
 * NOT revoke them (introspection stays active), but revoking the CONSENT
 * sessions of a subject cascades to every token chain minted under them:
 * introspection immediately answers active:false. This is the ratifica-A
 * mechanism — every session of a user dies the moment their credentials or
 * lifecycle state change (password change, suspend, delete).
 */

import { getOryConfig } from "./ory-config.js";

/**
 * Revoke every consent session of a subject (the kratos identity id riding
 * the tokens as `sub`). Idempotent by nature — revoking an already-empty
 * set is a 204 all the same. Best-effort shaped as a hard failure: callers
 * decide; a transport/refusal failure means sessions may survive, which is
 * a security-relevant fact the caller must weigh (fail-closed operations
 * treat it as fatal).
 */
export async function revokeHydraConsentSessions(subject: string): Promise<void> {
  const cfg = await getOryConfig();
  if (!cfg) {
    throw new Error("[auth/ory] consent revocation requested but engine is not ory or config incomplete");
  }
  const res = await fetch(
    `${cfg.hydra_admin_url}/oauth2/auth/sessions/consent?subject=${encodeURIComponent(subject)}&all=true`,
    { method: "DELETE" },
  );
  // 204 = revoked; 404 = no sessions to revoke (already dead — same end state)
  if (res.status !== 204 && res.status !== 404) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`hydra consent revocation failed (${res.status}): ${detail}`);
  }
}
