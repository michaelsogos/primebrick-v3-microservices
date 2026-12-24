/**
 * unseal-cli — the operator entrypoint of the vault-opening procedure.
 *
 * Runs INSIDE the galahad container (which is alive even when the service
 * cannot boot — the circular trap of total volatile loss: galahad's own
 * vault secrets are ciphertext, so the service dies before genesis, and
 * the rendezvous can never be republished from inside a booted service).
 *
 * Custody material arrives via env ONLY, never argv (argv is visible in
 * process lists): KMS_UNSEAL_PASSPHRASE or KMS_UNSEAL_SHARES (comma-separated
 * wire shares). Nothing is logged, nothing is persisted.
 *
 * meshPublish is a documented no-op here: the pull-trigger exists for LIVE
 * degraded consumers; the total-loss scenario means consumers are DEAD and
 * converge at boot by doctrine — the spec that drives this CLI restarts
 * them and measures their recovery end-to-end.
 */
import { createRedisClient } from "@primebrick/sdk";
import pg from "pg";
import { unsealMesh } from "../services/unseal.js";

const passphrase = process.env.KMS_UNSEAL_PASSPHRASE;
const sharesRaw = process.env.KMS_UNSEAL_SHARES;
const shares = sharesRaw ? sharesRaw.split(",").map((s) => s.trim()).filter((s) => s.length > 0) : undefined;

if (!passphrase && (!shares || shares.length < 2)) {
  console.error("unseal-cli: custody input missing — set KMS_UNSEAL_PASSPHRASE or KMS_UNSEAL_SHARES (>=2 shares)");
  process.exit(2);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("unseal-cli: DATABASE_URL missing — run inside the galahad container");
  process.exit(2);
}

const pool = new pg.Pool({ connectionString: databaseUrl });
const redis = await createRedisClient("redis://redis:6379");

try {
  const result = await unsealMesh(
    {
      pgQuery: async (sql, params) => pool.query(sql, params as never[]),
      redisSet: async (key, value) => {
        await redis.set(key, value);
      },
      meshPublish: async () => {
        // documented no-op — see header: dead consumers converge at boot.
      },
    },
    { passphrase, shares },
  );
  console.log(`unseal-ok generations=${result.generations.join(",")}`);
} catch (err) {
  console.error(`unseal-failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  await pool.end().catch(() => {});
  await redis.close().catch(() => {});
}
