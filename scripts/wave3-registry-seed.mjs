/**
 * wave3-registry-seed — drives the SAME write-path the platform uses
 * (galahad's makeTrustRegistry) with the script's own adoption of the mesh
 * root from the Redis rendezvous. This mirrors exactly what the install-time
 * ceremony (wave-7) will do: read the mesh, derive the registry signing key
 * in memory, sign every row at write time.
 *
 * Commands:
 *   seed           — trust spec-author-a + install specbrick (both signed rows)
 *   reseed-author  — delete + re-add spec-author-a (repair after the corruption scene)
 *   revoke-author  — revoke spec-author-a through the signed write-path
 *   teardown       — remove every fixture row (zero-residue contract)
 *
 * Runs INSIDE the lane container — pg resolution + lane-source imports.
 */
import { readFileSync } from "node:fs";
import pg from "pg";
import {
  createRedisClient,
  decodeMeshWindow,
  deriveRegistrySignSeed,
  ed25519PublicFromSeed,
} from "../../primebrick-v3-sdk/src/index.ts";
import { makeTrustRegistry } from "../../primebrick-us-v3/galahad/src/services/trust-registry.ts";

const LANE = "/mnt/host/d/git/primebrick/_lanes/py";
const SCRATCH = `${LANE}/.scratch-wave3`;
const DB_URL = "postgres://primebrick:primebrick_dev@postgres:5432/primebrick";
const REDIS_URL = "redis://redis:6379";

async function meshRegistryKeys() {
  const redis = await createRedisClient(REDIS_URL);
  const raw = await redis.get("kms:mesh:root");
  if (!raw) throw new Error("mesh rendezvous empty — the mesh does not exist");
  const window = decodeMeshWindow(raw);
  let current = 0;
  for (const gen of window.keys()) if (gen > current) current = gen;
  const rootMaterial = window.get(current);
  if (!rootMaterial) throw new Error(`mesh window lacks generation ${current}`);
  const registrySeed = await deriveRegistrySignSeed(new Uint8Array(rootMaterial));
  const registryPublicRaw = await ed25519PublicFromSeed(registrySeed);
  return { registrySeed, registryPublicRaw };
}

async function makeRegistry() {
  const keys = await meshRegistryKeys();
  const pool = new pg.Pool({ connectionString: DB_URL });
  const registry = makeTrustRegistry({
    query: async (text, params) => {
      const res = await pool.query(text, params);
      return { rows: res.rows };
    },
    registrySeed: keys.registrySeed,
    registryPublicRaw: keys.registryPublicRaw,
  });
  return { registry, pool };
}

function fixture() {
  return JSON.parse(readFileSync(`${SCRATCH}/fixture.json`, "utf8"));
}

function readManifest(tree) {
  return JSON.parse(readFileSync(`${tree}/brick-manifest.json`, "utf8"));
}

async function artifactHash(tree) {
  const { artifactHashOfManifest } = await import("../../primebrick-v3-sdk/src/brick/enrollment.ts");
  return artifactHashOfManifest(readManifest(tree));
}

async function seedAuthorAndBrick(registry) {
  const fx = fixture();
  const manifestA = readManifest(fx.trees.specbrick);
  await registry.addTrustedAuthor({
    author_label: "spec-author-a",
    public_key: manifestA.public_key,
    fingerprint: fx.author_a_fingerprint,
    trust_level: "dev",
  });
  await registry.installBrick({
    module_code: "specbrick",
    artifact_hash: await artifactHash(fx.trees.specbrick),
    installed_by: "wave3-spec",
  });
}

async function main() {
  const cmd = process.argv[2];
  const { registry, pool } = await makeRegistry();
  try {
    const fx = fixture();
    switch (cmd) {
      case "seed":
        await seedAuthorAndBrick(registry);
        console.log("SEEDED");
        break;
      case "reseed-author": {
        await registry.removeTrustedAuthor(fx.author_a_fingerprint);
        const manifestA = readManifest(fx.trees.specbrick);
        await registry.addTrustedAuthor({
          author_label: "spec-author-a",
          public_key: manifestA.public_key,
          fingerprint: fx.author_a_fingerprint,
          trust_level: "dev",
        });
        console.log("RESEEDED");
        break;
      }
      case "revoke-author":
        await registry.revokeTrustedAuthor(fx.author_a_fingerprint);
        console.log("REVOKED");
        break;
      case "teardown":
        await registry.removeTrustedAuthor(fx.author_a_fingerprint);
        await registry.uninstallBrick("specbrick");
        console.log("TEARDOWN_DONE");
        break;
      default:
        throw new Error(`unknown command '${cmd}'`);
    }
  } finally {
    await pool.end();
    process.exit(0);
  }
}

main().catch((e) => {
  console.error("seed failure:", e.message ?? e);
  process.exit(1);
});
