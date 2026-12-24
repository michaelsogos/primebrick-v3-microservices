/**
 * avalon-mint-credential — test-harness credential issuer.
 *
 * Runs INSIDE a fabric container (docker exec primebrick-avalon-dev bun
 * /mnt/host/.../avalon-mint-credential.mjs) and replicates EXACTLY the
 * governed write the brick's CredentialService performs:
 *   1. resolve the subject DEK through the official custody chain
 *      (RedisMeshRootStore → syncMeshFromInfra → MeshDekCustody.resolveDek —
 *      mint-on-absent, race-safe, exactly one DEK per subject)
 *   2. seal the server-generated secret with sealFieldValue (the same
 *      primitive the DAL write path uses — same envelope, same AAD binding)
 *   3. insert the base row + the _pii ext row in one transaction — the
 *      physical layout the SigV4 verifier reads back
 *
 * The credential is born with permissions ['avalon.upload','avalon.download']
 * and no namespace pin — the spec's probe scope. Printed once on stdout as
 * JSON: { uuid, access_key_id, secret_key } — the display-once contract,
 * harness-side.
 */
import pg from "pg";
import { randomBytes, randomUUID } from "node:crypto";
import {
  RedisMeshRootStore,
  MeshDekCustody,
  syncMeshFromInfra,
  anchorExistsPg,
} from "@primebrick/sdk";
import { sealFieldValue } from "@primebrick/dal-pg";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });

function generateAccessKeyId() {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const bytes = randomBytes(20);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

try {
  // redis coordinate rides the honest config row — the same one the brick reads.
  const cfg = await pool.query("select value from avalon.config_entries where key = 'redis_url' and deleted_at is null limit 1");
  const redisUrl = cfg.rows[0]?.value;
  if (!redisUrl) throw new Error("redis_url config row missing");

  // redis is an SDK dependency, not a brick one — resolve it through the
  // SDK package's own resolution root (pnpm never hoists transitives).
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

  const uuid = randomUUID();
  const accessKeyId = generateAccessKeyId();
  const secretKey = randomBytes(30).toString("base64url");

  const dek = await custody.resolveDek({ schema: "avalon", subject: uuid, execute });
  const ciphertext = sealFieldValue(dek, uuid, secretKey);

  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(
      `insert into avalon.s3_credentials (uuid, label, org_uuid, namespace_uuid, access_key_id, permissions, status, created_at, created_by, updated_at, updated_by, version)
       values ($1, $2, null, null, $3, $4::jsonb, 'active', now(), 'avalon-spec', now(), 'avalon-spec', 1)`,
      [uuid, "avalon-spec-probe", accessKeyId, JSON.stringify(["avalon.upload", "avalon.download"])],
    );
    await client.query(
      `insert into avalon.s3_credentials_pii (entity_uuid, secret_key_ciphertext) values ($1, $2)`,
      [uuid, ciphertext],
    );
    await client.query("commit");
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }

  console.log(JSON.stringify({ uuid, access_key_id: accessKeyId, secret_key: secretKey }));
  await redis.close();
} catch (e) {
  console.error(JSON.stringify({ error: String(e?.message ?? e).slice(0, 300) }));
  process.exit(1);
} finally {
  await pool.end().catch(() => {});
}
