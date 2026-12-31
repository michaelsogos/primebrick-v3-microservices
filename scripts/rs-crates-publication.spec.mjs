/**
 * SPEC — RS-H3 crates.io publication: the END-USER contract of the public
 * rust library train (piano rs RS-H3 TIC, 2026-12-30).
 *
 * END-USER RESULT UNDER TEST: a rust brick author anywhere in the world —
 * no lane, no path dependency, no machine of ours — can depend on the
 * primebrick rust train and build. The contract:
 *
 *   1. all five crates exist on crates.io at exactly version 3.0.0, not
 *      yanked — the product train alignment made public;
 *   2. exactly one version exists per crate — no accidental publishes;
 *   3. every crate page carries the metadata a consumer evaluates:
 *      description, license, repository link;
 *   4. the train is coherent: primebrick-sdk 3.0.0 declares registry
 *      dependencies on primebrick-core and primebrick-dal-pg at "=3.0.0" —
 *      the path form is stripped in publication, never leaked;
 *   5. THE PROOF: a fresh cargo project depending ONLY on
 *      `primebrick-sdk = "=3.0.0"` — no path, no workspace, no lane —
 *      compiles green calling real sdk surface, and `cargo tree` resolves
 *      the whole train (all five crates at 3.0.0) from the registry alone.
 *
 * RED state before publication: the crates do not exist — every check fails.
 *
 * Run — inside the governed specbox (check 5 spawns the rust dev container
 * itself, docker-in-docker through the socket):
 *   MSYS_NO_PATHCONV=1 docker run --rm \
 *     -v /var/run/docker.sock:/var/run/docker.sock \
 *     -v /mnt/host/d/git/primebrick:/mnt/host/d/git/primebrick \
 *     -w /mnt/host/d/git/primebrick/_lanes/rs/primebrick-us-v3 \
 *     primebrick-us-specbox:dev \
 *     bun scripts/rs-crates-publication.spec.mjs
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const CRATES = [
  "primebrick-decimal",
  "primebrick-core",
  "primebrick-dal-macros",
  "primebrick-dal-pg",
  "primebrick-sdk",
];
const UA = { "User-Agent": "primebrick-lane-rs-publication-spec (contact: dev@primebrick.dev)" };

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

await check("1. all five crates exist at exactly 3.0.0, not yanked", async () => {
  for (const name of CRATES) {
    const data = await apiJson(`https://crates.io/api/v1/crates/${name}/versions`);
    const v = data.versions?.find((x) => x.num === "3.0.0");
    assert.ok(v, `${name}: version 3.0.0 not found on crates.io`);
    assert.ok(!v.yanked, `${name}: 3.0.0 is yanked`);
  }
});

await check("2. exactly one version per crate — no accidental publishes", async () => {
  for (const name of CRATES) {
    const data = await apiJson(`https://crates.io/api/v1/crates/${name}/versions`);
    assert.equal(data.versions?.length, 1, `${name}: ${data.versions?.length} versions exist, expected exactly 1`);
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

await check("4. train coherence: sdk 3.0.0 deps are registry-form =3.0.0, path stripped", async () => {
  const data = await apiJson("https://crates.io/api/v1/crates/primebrick-sdk/3.0.0/dependencies");
  const deps = data.dependencies ?? [];
  const core = deps.find((d) => d.crate_id === "primebrick-core");
  const dalpg = deps.find((d) => d.crate_id === "primebrick-dal-pg");
  assert.ok(core, "sdk does not depend on primebrick-core");
  assert.ok(dalpg, "sdk does not depend on primebrick-dal-pg");
  assert.equal(core.req, "=3.0.0", `core dep req is ${core.req}`);
  assert.equal(dalpg.req, "=3.0.0", `dal-pg dep req is ${dalpg.req}`);
});

await check("5. PROOF: fresh project builds on primebrick-sdk alone, whole train resolves from registry", async () => {
  /* the end-user act, byte for byte: empty dir, one dependency line, real
   * surface calls — no lane, no path, no workspace. cargo tree must show all
   * five crates at 3.0.0 resolved from the registry. */
  const script = [
    "set -eo pipefail",
    "mkdir -p /tmp/h3proof/src",
    "cd /tmp/h3proof",
    "printf '%s\n' '[package]' 'name = \"h3proof\"' 'version = \"0.1.0\"' 'edition = \"2021\"' '' '[dependencies]' 'primebrick-sdk = \"=3.0.0\"' > Cargo.toml",
    "printf '%s\n' 'fn main() {' '    let perms = vec![String::from(\"entity.read\")];' '    assert!(primebrick_sdk::rbac::is_permission_granted(&perms, \"entity.read\"));' '    assert!(!primebrick_sdk::rbac::is_permission_granted(&perms, \"entity.write\"));' '    let h = primebrick_sdk::api_key::hash_api_key(\"pbk_enduserproof\");' '    assert!(!h.is_empty());' '    println!(\"h3-proof: sdk consumed from registry alone\");' '}' > src/main.rs",
    "cargo build --quiet 2>&1 | tail -5",
    "cargo tree --prefix none 2>/dev/null | grep -E '^primebrick-(sdk|core|dal-pg|dal-macros|decimal) ' | sort -u",
    "./target/debug/h3proof",
  ].join(" && ");
  let out;
  try {
    out = execFileSync("docker", [
      "run", "--rm",
      "-v", "primebrick-rs-cargo-registry:/usr/local/cargo/registry",
      "primebrick-v3-dal-rs:dev",
      "bash", "-c", script,
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 1500000 });
  } catch (e) {
    const tail = `${e.stdout ?? ""}\n${e.stderr ?? ""}`.split("\n").slice(-8).join("\n");
    throw new Error(`fresh-project build failed:\n${tail}`);
  }
  for (const name of CRATES) {
    assert.ok(out.includes(`${name} v3.0.0`), `cargo tree missing ${name} v3.0.0 — got tree lines:\n${out.split("\n").filter((l) => l.includes("primebrick")).join("\n").slice(0, 300)}`);
  }
  assert.ok(out.includes("h3-proof: sdk consumed from registry alone"), "the proof binary did not run green");
});

console.log(`\nrs-crates-publication spec: PASS ${pass} FAIL ${fail}`);
if (fail > 0) {
  console.log("failures:", failures.join(" | "));
  process.exit(1);
}
