/**
 * SPEC — rust train release verification: the END-USER contract of any
 * published train version (piano rs RS-W66 TIC, 2026-12-31). Durable
 * successor of rs-crates-publication.spec.mjs (which pinned the 3.0.0
 * first-publication shape including the exactly-one-version invariant —
 * meaningless after the second release).
 *
 * END-USER RESULT UNDER TEST: a rust brick author anywhere in the world —
 * no lane, no path dependency, no machine of ours — can depend on the
 * primebrick rust train at the released version and build. The contract:
 *
 *   1. all five crates exist on crates.io at exactly TRAIN_VERSION, not
 *      yanked;
 *   2. the expected version count per crate (catches accidental extra
 *      publishes — grows by one per train release);
 *   3. every crate page carries the metadata a consumer evaluates:
 *      description, license, repository link;
 *   4. the train is coherent: primebrick-sdk TRAIN_VERSION declares registry
 *      dependencies on primebrick-core and primebrick-dal-pg at the exact
 *      same train version — the path form is stripped, never leaked;
 *   5. THE PROOF: a fresh cargo project depending ONLY on
 *      `primebrick-sdk = "=<TRAIN_VERSION>"` — no path, no workspace, no
 *      lane — compiles green calling real sdk surface, and `cargo tree`
 *      resolves the whole train (all five crates at TRAIN_VERSION) from
 *      the registry alone.
 *
 * RED state before the release: TRAIN_VERSION does not exist — checks 1/2/4/5
 * fail for exactly that reason (non-vacuous: check 3 passes already, it
 * describes crate pages, not the version).
 *
 * Run — inside the governed specbox (check 5 spawns the rust dev container
 * itself, docker-in-docker through the socket):
 *   MSYS_NO_PATHCONV=1 docker run --rm \
 *     -v /var/run/docker.sock:/var/run/docker.sock \
 *     -v /mnt/host/d/git/primebrick:/mnt/host/d/git/primebrick \
 *     -w /mnt/host/d/git/primebrick/_lanes/rs/primebrick-us-v3 \
 *     -e TRAIN_VERSION=3.0.1 -e TRAIN_VERSION_COUNT=2 \
 *     primebrick-us-specbox:dev \
 *     bun scripts/rs-train-release.spec.mjs
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const VERSION = process.env.TRAIN_VERSION;
const EXPECTED_COUNT = Number(process.env.TRAIN_VERSION_COUNT ?? "0");
if (!VERSION || !/^\d+\.\d+\.\d+$/.test(VERSION)) {
  console.error("TRAIN_VERSION env required in bare semver form (e.g. 3.0.1)");
  process.exit(2);
}
if (!Number.isInteger(EXPECTED_COUNT) || EXPECTED_COUNT < 1) {
  console.error("TRAIN_VERSION_COUNT env required (expected published version count per crate)");
  process.exit(2);
}

const CRATES = [
  "primebrick-decimal",
  "primebrick-core",
  "primebrick-dal-macros",
  "primebrick-dal-pg",
  "primebrick-sdk",
];
const UA = { "User-Agent": "primebrick-lane-rs-train-release-spec (contact: dev@primebrick.dev)" };

let pass = 0, fail = 0;
const failures = [];
async function check(label, fn) {
  try {
    await fn();
    pass++;
    console.log(`  PASS ${label}`);
  } catch (err) {
    fail++;
    failures.push(label);
    console.log(`  FAIL ${label}: ${String(err.message ?? err).slice(0, 300)}`);
  }
}

async function apiJson(url) {
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

await check(`1. all five crates exist at exactly ${VERSION}, not yanked`, async () => {
  for (const name of CRATES) {
    const data = await apiJson(`https://crates.io/api/v1/crates/${name}/versions`);
    const v = data.versions?.find((x) => x.num === VERSION);
    assert.ok(v, `${name}: version ${VERSION} not found on crates.io`);
    assert.ok(!v.yanked, `${name}: ${VERSION} is yanked`);
  }
});

await check(`2. exactly ${EXPECTED_COUNT} versions per crate — no accidental publishes`, async () => {
  for (const name of CRATES) {
    const data = await apiJson(`https://crates.io/api/v1/crates/${name}/versions`);
    assert.equal(data.versions?.length, EXPECTED_COUNT, `${name}: ${data.versions?.length} versions exist, expected exactly ${EXPECTED_COUNT}`);
  }
});

await check("3. every crate page carries description + license + repository", async () => {
  for (const name of CRATES) {
    const data = await apiJson(`https://crates.io/api/v1/crates/${name}`);
    const krate = data.crate;
    assert.ok(krate.description && krate.description.length >= 20, `${name}: missing credible description`);
    assert.ok(krate.repository?.startsWith("https://github.com/"), `${name}: missing repository link`);
    const data2 = await apiJson(`https://crates.io/api/v1/crates/${name}/versions`);
    assert.ok(data2.versions?.[0]?.license, `${name}: missing license on the published version`);
  }
});

await check(`4. train coherence: sdk ${VERSION} deps are registry-form =${VERSION}, path stripped`, async () => {
  const data = await apiJson(`https://crates.io/api/v1/crates/primebrick-sdk/${VERSION}/dependencies`);
  const deps = data.dependencies ?? [];
  const core = deps.find((d) => d.crate_id === "primebrick-core");
  const dalpg = deps.find((d) => d.crate_id === "primebrick-dal-pg");
  assert.ok(core, "sdk does not depend on primebrick-core");
  assert.ok(dalpg, "sdk does not depend on primebrick-dal-pg");
  assert.equal(core.req, `=${VERSION}`, `core dep req is ${core.req}`);
  assert.equal(dalpg.req, `=${VERSION}`, `dal-pg dep req is ${dalpg.req}`);
});

await check(`5. THE PROOF: fresh project on primebrick-sdk =${VERSION} builds, train resolved from registry`, async () => {
  const probe = [
    "set -e",
    "export CARGO_HOME=/tmp/cargo-home-probe",
    "rm -rf /tmp/train-probe && mkdir -p /tmp/train-probe/src",
    "cd /tmp/train-probe",
    `printf '[package]\\nname = "train-probe"\\nversion = "0.0.0"\\nedition = "2021"\\n\\n[dependencies]\\nprimebrick-sdk = "=${VERSION}"\\n' > Cargo.toml`,
    'printf \'fn main() { let _v = primebrick_sdk::instance_identity::get_instance_id(); assert!(!_v.is_empty()); println!("probe-ok"); }\\n\' > src/main.rs',
    "cargo build --quiet 2>&1 | tail -3",
    "out=$(cargo tree --quiet 2>/dev/null || cargo tree 2>/dev/null)",
    "echo \"$out\"",
    `for c in primebrick-decimal primebrick-core primebrick-dal-macros primebrick-dal-pg primebrick-sdk; do`,
    `  echo \"$out\" | grep -q \"$c v${VERSION}\" || { echo \"TRAIN-MISSING $c@${VERSION}\"; exit 1; }`,
    `done`,
    "echo TRAIN-RESOLVED-5/5",
  ].join("\n");
  const out = execFileSync("docker", [
    "run", "--rm",
    "--name", "spec-rs-trainprobe",
    "--label", "com.docker.compose.project=prime-bricks-specs",
    "-e", "CARGO_TERM_COLOR=never",
    "rust:1.100.1-slim-bookworm",
    "bash", "-c", probe,
  ], { encoding: "utf8", timeout: 560000, stdio: ["ignore", "pipe", "pipe"] });
  assert.ok(out.includes("TRAIN-RESOLVED-5/5"), `train resolution incomplete: ${out.slice(-300)}`);
});

console.log(`\nSPEC train-release ${VERSION}: PASS ${pass} FAIL ${fail}`);
if (failures.length) console.log(`failed: ${failures.join(" | ")}`);
process.exit(fail ? 1 : 0);
