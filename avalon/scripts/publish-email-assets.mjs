/**
 * publish-email-assets — operational publishing of transactional-email icon PNGs
 * into the avalon public-asset plane, through the REAL ingest pipeline
 * (bytepathService.ingestBytes — L1/L2 scan gates, tenant authority, metadata tx,
 * physical staging in SeaweedFS) followed by publicAssetsService.publishAsset.
 * Never a raw insert: the rows this script births are indistinguishable from
 * plane-native ones. Idempotent: keys already active in the plane are skipped.
 *
 * Runs INSIDE the avalon container (needs docker-network DNS for postgres +
 * seaweed), repo-mounted:
 *   docker exec primebrick-avalon-dev bun /mnt/host/d/git/primebrick/primebrick-us-v3/avalon/scripts/publish-email-assets.mjs /mnt/host/d/git/primebrick/primebrick-us-v3/temp/email-icons
 */
import { readdirSync, readFileSync } from "node:fs";
import { initDal, getDal } from "../src/db/dal.ts";
import { VaultSecrets, RedisMeshRootStore, MeshDekCustody, syncMeshFromInfra, anchorExistsPg, setVaultSecrets } from "@primebrick/sdk";
import { bytepathService } from "../src/services/bytepath.ts";
import { publicAssetsService } from "../src/services/public-assets.ts";

const ACTOR = "ops:publish-email-assets";
const iconsDir = process.argv[2];
if (!iconsDir) {
  console.error("usage: publish-email-assets.mjs <iconsDir>");
  process.exit(2);
}

await initDal();
const pool = getDal().getPool();

// Vault boot — same construction vault-boot performs per service (proven pattern:
// avalon/scripts/vault-default-probe.mjs). seaweedfs credentials live in the vault;
// without this the bytepath S3 seam refuses fail-closed.
{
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
  const vault = new VaultSecrets({ execute, resolveDek: (input) => custody.resolveDek(input) });
  await vault.load();
  setVaultSecrets(vault);
  await redis.close();
}
try {
  // Namespace + org authority: reuse the provenance of the already-published
  // asset family — never hardcoded uuids, always derived from the live plane.
  const ref = await pool.query(
    `select o.namespace_uuid, o.org_uuid from avalon.objects o
     where o.key = 'email/v1/shield-red.png' and o.deleted_at is null limit 1`,
  );
  if (!ref.rows[0]) throw new Error("reference object email/v1/shield-red.png missing — plane unseeded?");
  const { namespace_uuid, org_uuid } = ref.rows[0];

  // publish_asset.published_by is a user uuid — the actor of record must be the
  // platform admin, never a process string (provenance truthfulness).
  const admin = await pool.query(
    `select uuid from public.user_profiles where email = 'admin@acme.local.it.com' and deleted_at is null limit 1`,
  );
  if (!admin.rows[0]) throw new Error("platform admin user missing — dev seed absent?");
  const publisherUuid = admin.rows[0].uuid;

  // --withdraw=key1,key2 — operational retirement of superseded asset keys.
  // Withdraw is the admin kill-switch: rows survive with status 'withdrawn',
  // history never erasure. Only keys with an active asset are touched.
  const withdrawArg = process.argv.find((a) => a.startsWith("--withdraw="));
  if (withdrawArg) {
    const keys = withdrawArg.slice("--withdraw=".length).split(",").filter(Boolean);
    let withdrawn = 0;
    for (const key of keys) {
      const row = await pool.query(
        `select uuid from avalon.public_assets where asset_key = $1 and status = 'active'`,
        [key],
      );
      if (!row.rows[0]) {
        console.log(`skip withdraw ${key} — no active asset`);
        continue;
      }
      await publicAssetsService.withdrawAsset({ asset_uuid: row.rows[0].uuid }, publisherUuid);
      withdrawn++;
      console.log(`withdrawn ${key}`);
    }
    console.log(`done — ${withdrawn} withdrawn`);
    await getDal().close();
    process.exit(0);
  }

  const { createHash } = await import("node:crypto");
  const files = readdirSync(iconsDir).filter((f) => f.endsWith(".png"));
  let published = 0, skipped = 0, updated = 0;
  for (const file of files.sort()) {
    const assetKey = `email/v1/${file}`;
    const bytes = readFileSync(`${iconsDir}/${file}`);
    const localSha = createHash("sha256").update(bytes).digest("hex");
    const existing = await pool.query(
      `select pa.uuid as asset_uuid, ov.sha256 from avalon.public_assets pa
       join avalon.object_versions ov on ov.uuid = pa.object_version_uuid
       where pa.asset_key = $1 and pa.status = 'active'`,
      [assetKey],
    );
    if (existing.rows[0] && existing.rows[0].sha256 === localSha) {
      skipped++;
      console.log(`skip ${assetKey} — already active, bytes identical`);
      continue;
    }
    if (existing.rows[0]) {
      // bytes changed (e.g. logo re-render) — withdraw the stale asset, then
      // publish the new version under the same key. Templates never change:
      // the asset_key is the stable contract, the bytes are the versioned truth.
      await publicAssetsService.withdrawAsset({ asset_uuid: existing.rows[0].asset_uuid }, publisherUuid);
      // withdraw alone never frees the path: public_assets_path_live_uq indexes
      // WHERE deleted_at IS NULL. The index design anticipates reuse after
      // soft-delete; history survives in the soft-deleted row and the immutable
      // object chain. Without this the republish throws 23505 (D4/D5 lesson).
      await pool.query(
        `update avalon.public_assets set deleted_at = now(), deleted_by = $2 where uuid = $1`,
        [existing.rows[0].asset_uuid, ACTOR + ":update-rotate"],
      );
      const r = await bytepathService.ingestBytes(namespace_uuid, assetKey, bytes, org_uuid, ACTOR);
      await publicAssetsService.publishAsset({ object_uuid: r.object_uuid, asset_key: assetKey }, publisherUuid);
      updated++;
      console.log(`updated ${assetKey} (${bytes.length} bytes, object ${r.object_uuid})`);
      continue;
    }
    const r = await bytepathService.ingestBytes(namespace_uuid, assetKey, bytes, org_uuid, ACTOR);
    await publicAssetsService.publishAsset({ object_uuid: r.object_uuid, asset_key: assetKey }, publisherUuid);
    published++;
    console.log(`published ${assetKey} (${bytes.length} bytes, object ${r.object_uuid})`);
  }
  console.log(`done — ${published} published, ${updated} updated, ${skipped} skipped`);
} finally {
  await getDal().close();
}
