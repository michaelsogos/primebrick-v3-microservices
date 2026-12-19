/**
 * Config-secret vault wiring (arch-vault-kms V2) — the BE-side composition
 * root for the SAME custody machinery the SDK factory gives every us-v3
 * service. be-v3 boots manually, so the wiring is manual too — mirroring
 * the wireFabricKeyProvider precedent in this very module family.
 *
 * What boots here, in one call (sdk `bootVaultSecrets`):
 *   mesh sync (Redis rendezvous) → vault load → just-in-time migration →
 *   plaintext-death sweep + audit scrub → fail-closed enforcement →
 *   rotation-hint subscription (vault.rotated).
 *
 * Declaration classes (V2 design, ratified decision B — migration AND
 * birth purification):
 *   - oidc/idp client secrets: OPERATOR COPY — they are one half of a
 *     credential whose other half lives inside Casdoor; never generatable,
 *     copied as-is, plaintext then dies in config AND in audit deltas.
 *   - mfa/notification signing secrets: GENERATE-PURE — fresh random
 *     material at migration, the well-known seeded values are never copied
 *     (they are committed in git — they deserve death, not migration).
 *     Cost bounded to in-flight artifacts: mfa challenges (5min TTL) and
 *     outstanding invitation links — accepted in the design.
 *   - shield/gateway keys: CONDITIONAL-LIVE — present only in GATEWAY-mode
 *     deployments (authentication.mdx contract); copy-if-present,
 *     required=false, absent in STANDALONE dev by design.
 */

import {
  bootVaultSecrets,
  NatsClient,
  logger,
  VAULT_ROTATED_SUBJECT,
  type SqlPoolPort,
  type VaultBootNatsPort,
} from "@primebrick/sdk";
import { getPool } from "../../db/dal-gateway.js";

const natsPort: VaultBootNatsPort = {
  subscribe: (subject, handler) => NatsClient.subscribe(subject, handler),
};

/**
 * Boot the config-secret vault for the BE. MUST run after the NATS connect
 * (the rotation-hint subscription needs the broker) and after initCache
 * (the mesh rendezvous is Redis). Idempotent by construction: a lifecycle
 * re-run after a NATS permanent close re-executes migration harmlessly
 * (the two-pass sweep re-judges existence) and re-wires the hint.
 */
export async function bootConfigVault(): Promise<void> {
  // standards-exempt: getPool — same sanctioned raw-pool seam as the fabric secret-vault wiring; boot infra parameterized SQL, never entity writes
  const pool = getPool() as unknown as SqlPoolPort;
  await bootVaultSecrets({
    pool,
    ownSchema: "system",
    serviceName: "be",
    nats: natsPort,
    secrets: [
      { key: "oidc_client_secret" },
      { key: "idp_client_secret" },
      { key: "mfa_challenge_signing_secret", migrate_from_config: false, generate_bytes: 32 },
      { key: "notification_alert_secret", migrate_from_config: false, generate_bytes: 32 },
      { key: "service_client_shield_secret", required: false },
      { key: "service_client_shield_secret_header", required: false },
      { key: "gateway_public_secret", required: false },
      { key: "gateway_public_secret_header", required: false },
    ],
  });
  // Rotation convergence for the casdoor machine client: the secret lives
  // INSIDE the lazily-built CasdoorApiClient instance, so a rotation must
  // rebuild it — the reload inside bootVaultSecrets alone cannot reach it.
  // (V2 design: rotation = client rebuild on vault.rotated.)
  await NatsClient.subscribe(VAULT_ROTATED_SUBJECT, async (payload) => {
    const hint = payload as { key?: string };
    if (hint.key !== "idp_client_secret") return;
    try {
      const { resetCasdoorClient } = await import("../auth/services/casdoor.service.js");
      resetCasdoorClient();
      logger.done("casdoor machine client reset after idp_client_secret rotation", { tags: ["casdoor"] });
    } catch (error) {
      logger.warn("casdoor client reset after rotation failed — next init re-resolves", { tags: ["casdoor"], error });
    }
  });
}
