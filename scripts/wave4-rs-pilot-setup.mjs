/**
 * wave4-rs-pilot-setup — the RS-LANE port of wave4-pilot-setup (RS-W77 batch-c).
 * Same machinery, same doctrine; the rust artifact shape differs in one point:
 * target/ is cargo build cache, never artifact — the only detritus addition.
 *
 * wave4-pilot-setup — the REAL pilot installation driver (wave-4 closeout,
 * arch-module-certification.md §12): signs the py-boilerplate artifact with
 * the real wave-2 authoring tool and installs it through the signed
 * write-path — the same machinery the install-time ceremony (wave-7) will
 * use. This is NOT a fixture: the pilot author key lives in stable lane
 * custody outside every repo, the installation rows are real platform
 * state and survive teardown by design.
 *
 * Idempotent by construction: keygen is skipped when the key exists,
 * re-signing happens every run (the artifact may have drifted), the
 * install write-path reads first and only mutates on drift (uninstall +
 * reinstall — the registry API is insert-only, never hand-SQL).
 *
 * Assembly shape (ledgered decision): the dev-lane artifact IS the source
 * tree, but signing happens on an ASSEMBLED COPY — full tree minus runtime
 * detritus (__pycache__, *.pyc, .git, node_modules, scratch) — mirroring
 * the production doctrine "sign what ships". The manifest alone is then
 * deployed at the live tree root: the boot consumes only the manifest,
 * and bit-exact tree verification is wave-7 install territory, never
 * wave-4. Commands:
 *   setup — keygen + assemble + sign + deploy manifest + install write-path
 *   manifest-hash — print the current artifact hash of the deployed manifest
 *
 * Runs INSIDE the lane container (doctrine: no host execution, pg/sdk
 * resolution, lane-source imports). ONE process — the sdk src import cost
 * (~58s cold transpile, ledger 11.6) is paid exactly once.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
// deterministic resolution — the python precedent resolved pg through bun's
// global cache by accident (lancelot-py's container happened to carry it).
// The rs lane pins the require root to the lancelot package whose workspace
// node_modules link pg deterministically (measured 2027-01-01, RS-W77).
const require = createRequire("/mnt/host/d/git/primebrick/_lanes/rs/primebrick-us-v3/lancelot/package.json");
const pg = require("pg");

const LANE = "/mnt/host/d/git/primebrick/_lanes/rs";
const KEY_HOME = `${LANE}/.pilot-keyhome`;
const CLI = `${LANE}/primebrick-v3-sdk/src/cli/primebrick-brick.ts`;
const BRICK_DIR = `${LANE}/primebrick-us-v3/rs-boilerplate`;
const ASSEMBLY = `${LANE}/.scratch-wave4-rs-pilot/assembly`;
const KEY_ID = "lane-dev-author";
const BRICK_CODE = "boilerplate";
const DB_URL = "postgres://primebrick:primebrick_dev@postgres:5432/primebrick";
const REDIS_URL = "redis://redis:6379";

/** detritus excluded from the signed assembly — runtime noise that would
 *  churn the artifact hash without carrying artifact meaning. Fixed list,
 *  never parameterizable (same governed-seam philosophy as the tool). */
const DETRITUS = new Set(["target", "node_modules", ".git"]);
const DETRITUS_EXT = [".DS_Store"];

function fact(step, data) {
  console.log(`FACT ${JSON.stringify({ step, ...data })}`);
}

function brickCli(args) {
  return execFileSync("bun", [CLI, ...args], {
    encoding: "utf8",
    env: { ...process.env, PRIMEBRICK_KEY_HOME: KEY_HOME },
  });
}

function copyAssembly(src, dst) {
  rmSync(dst, { recursive: true, force: true });
  mkdirSync(dst, { recursive: true });
  const walk = (from, to) => {
    for (const entry of readdirSync(from).sort()) {
      if (DETRITUS.has(entry)) continue;
      if (entry === "brick-manifest.json") continue;
      const full = join(from, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        walk(full, join(to, entry));
      } else if (st.isFile()) {
        if (DETRITUS_EXT.some((ext) => entry.endsWith(ext))) continue;
        mkdirSync(to, { recursive: true });
        cpSync(full, join(to, entry));
      }
    }
  };
  walk(src, dst);
}

function ensureKey() {
  mkdirSync(KEY_HOME, { recursive: true });
  const keyPath = `${KEY_HOME}/${KEY_ID}.ed25519.pkcs8.b64`;
  if (existsSync(keyPath)) {
    // reuse — authorship continuity: every update stays pinned to the same key
    return { created: false };
  }
  brickCli(["keygen", "--key-id", KEY_ID]);
  return { created: true };
}

async function main() {
  const cmd = process.argv[2] ?? "setup";

  if (cmd === "manifest-hash") {
    const { artifactHashOfManifest } = await import("../../primebrick-v3-sdk/src/brick/enrollment.ts");
    const manifest = JSON.parse(readFileSync(`${BRICK_DIR}/brick-manifest.json`, "utf8"));
    process.stdout.write(artifactHashOfManifest(manifest));
    process.exit(0);
  }

  // 1. key custody — stable lane home, outside every repo
  const key = ensureKey();

  // 2. assemble — clean copy minus detritus
  copyAssembly(BRICK_DIR, ASSEMBLY);

  // 3. sign the assembly through the real authoring tool
  brickCli([
    "sign", "--dir", ASSEMBLY, "--key-id", KEY_ID,
    "--brick-code", BRICK_CODE, "--brick-name", "Rust Boilerplate",
    "--brick-version", "0.1.0", "--author", "lane-dev-author",
  ]);

  // 4. verify round-trip through the real tool — the assembly must be sound
  brickCli(["verify", "--dir", ASSEMBLY]);

  // 5. deploy the manifest at the live tree root — the boot consumes it there
  cpSync(`${ASSEMBLY}/brick-manifest.json`, `${BRICK_DIR}/brick-manifest.json`);

  // 6. install write-path — mesh-derived registry keys, real galahad registry
  const {
    createRedisClient, decodeMeshWindow, deriveRegistrySignSeed, ed25519PublicFromSeed,
    artifactHashOfManifest, authorFingerprintOfManifest,
  } = await import("../../primebrick-v3-sdk/src/index.ts");
  const { makeTrustRegistry } = await import("../../primebrick-us-v3/galahad/src/services/trust-registry.ts");

  const manifest = JSON.parse(readFileSync(`${ASSEMBLY}/brick-manifest.json`, "utf8"));
  const artifactHash = artifactHashOfManifest(manifest);
  const fingerprint = await authorFingerprintOfManifest(manifest);
  const publicKey = manifest.public_key;

  const redis = await createRedisClient(REDIS_URL);
  const raw = await redis.get("kms:mesh:root");
  if (!raw) throw new Error("mesh rendezvous empty — the mesh does not exist");
  const window = decodeMeshWindow(raw);
  let current = 0;
  for (const gen of window.keys()) if (gen > current) current = gen;
  const registrySeed = await deriveRegistrySignSeed(new Uint8Array(window.get(current)));
  const registryPublicRaw = await ed25519PublicFromSeed(registrySeed);
  const pool = new pg.Pool({ connectionString: DB_URL });
  const registry = makeTrustRegistry({
    query: async (text, params) => {
      const res = await pool.query(text, params);
      return { rows: res.rows };
    },
    registrySeed,
    registryPublicRaw,
  });

  // trusted author — read-verified first, add only when missing
  const authors = await registry.readTrustedAuthors();
  const authorPresent = authors.valid.some((r) => r.fingerprint === fingerprint && r.status === "active");
  if (!authorPresent) {
    await registry.addTrustedAuthor({
      author_label: KEY_ID,
      public_key: publicKey,
      fingerprint,
      trust_level: "dev",
    });
  }

  // installed brick — read-verified; hash drift = uninstall + reinstall
  const bricks = await registry.readInstalledBricks();
  const installed = bricks.valid.find((r) => r.module_code === BRICK_CODE);
  let installAction = "unchanged";
  if (!installed) {
    await registry.installBrick({ module_code: BRICK_CODE, artifact_hash: artifactHash, installed_by: KEY_ID });
    installAction = "installed";
  } else if (installed.artifact_hash !== artifactHash) {
    await registry.uninstallBrick(BRICK_CODE);
    await registry.installBrick({ module_code: BRICK_CODE, artifact_hash: artifactHash, installed_by: KEY_ID });
    installAction = "reinstalled-hash-drift";
  }

  await pool.end();
  try { redis?.quit?.(); } catch { /* best-effort close */ }

  fact("setup", {
    key_created: key.created,
    fingerprint,
    artifact_hash: artifactHash,
    author_present: authorPresent,
    install_action: installAction,
  });
  console.log("PILOT_SETUP_DONE");
  process.exit(0);
}

main().catch((e) => {
  console.error("pilot setup failure:", e.message ?? e);
  process.exit(1);
});
