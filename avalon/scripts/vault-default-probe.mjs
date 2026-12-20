/**
 * vault-default-probe — fleet-wide vault default verification harness.
 *
 * Runs INSIDE any brick container (herald in the spec — deliberately NOT
 * avalon, so the proof is cross-brick). Constructs the SDK VaultSecrets
 * WITHOUT the schema override — the exact construction vault-boot performs
 * for every service at every boot — and reads one real key. Post-rename
 * this only succeeds if the SDK default truly points at avalon AND the
 * custody tables traveled with the schema. Prints JSON on stdout:
 *   { ok: true, value_shape }  |  { ok: false, error }
 */
import pg from "pg";
import {
  VaultSecrets,
  RedisMeshRootStore,
  MeshDekCustody,
  syncMeshFromInfra,
  anchorExistsPg,
} from "@primebrick/sdk";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
try {
  const cfg = await pool.query("select value from avalon.config_entries where key = 'redis_url' and deleted_at is null limit 1");
  const redisUrl = cfg.rows[0]?.value;
  if (!redisUrl) throw new Error("redis_url config row missing");

  const { createRequire } = await import("node:module");
  const sdkRequire = createRequire(import.meta.resolve("@primebrick/sdk"));
  const { createClient } = sdkRequire("redis");
  const redis = createClient({ url: redisUrl });
  await redis.connect();

  const meshStore = new RedisMeshRootStore();
  const execute = async (sql, params) => {
    const r = await pool.query(sql, params);
    return { rows: r.rows };
  };
  await syncMeshFromInfra(meshStore, {
    redisGet: async (key) => redis.get(key),
    anchorExists: () => anchorExistsPg(execute),
  });
  const custody = new MeshDekCustody(meshStore);

  // THE PROOF: no schema passed — the fleet-wide default governs.
  const vault = new VaultSecrets({
    execute,
    resolveDek: (input) => custody.resolveDek(input),
  });
  await vault.load();
  const value = vault.get("seaweedfs_s3_endpoint");
  console.log(JSON.stringify({ ok: typeof value === "string" && value.startsWith("http"), value_shape: typeof value === "string" ? value.slice(0, 32) : String(value) }));
  await redis.close();
} catch (e) {
  console.log(JSON.stringify({ ok: false, error: String(e?.message ?? e).slice(0, 250) }));
} finally {
  await pool.end().catch(() => {});
}
