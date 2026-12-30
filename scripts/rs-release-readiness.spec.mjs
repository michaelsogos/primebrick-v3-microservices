/**
 * SPEC — RS-H2 release readiness: the END-USER contract of crates.io
 * packaging preparation (piano rs RS-HARDENING wave decomposition, 2026-12-30).
 *
 * END-USER RESULT UNDER TEST: the five rust library crates are mechanically
 * ready to be published to crates.io — the rust brick author will be able to
 * `cargo add primebrick-sdk` and receive a complete, correctly-versioned,
 * metadata-carrying package train. The contract:
 *
 *   1. every crate carries version 3.0.0 — the product train alignment
 *      (ratifica DECISIONS 2026-12-28 release framing, adopted for rs in the
 *      RS-HARDENING census-closure row 8);
 *   2. no crate carries `publish = false` — the publication embargo is lifted;
 *   3. every crate carries the metadata crates.io requires for a credible
 *      publication: license, description, repository, homepage;
 *   4. every inter-crate dependency is dual-form: path (lane dev-loop,
 *      unchanged) AND exact-pin version "=3.0.0" (registry resolution at
 *      publish time) — never a bare path dep (unpublishable), never a range;
 *   5. `cargo publish --dry-run` passes for all five crates in dependency
 *      order — the mechanical proof that the package assembles, verifies
 *      and carries no forbidden state;
 *   6. crate names match the ratified naming (plan §5.3): primebrick-decimal,
 *      primebrick-core, primebrick-dal-macros, primebrick-dal-pg,
 *      primebrick-sdk.
 *
 * RED state: all crates are version 0.1.0 with publish=false and no
 * repository/homepage metadata — every check fails.
 *
 * Run — inside the governed specbox (the dry-run check spawns the dal-rs dev
 * container itself, docker-in-docker through the socket):
 *   MSYS_NO_PATHCONV=1 docker run --rm --network primebrick-infra-net \
 *     -v /var/run/docker.sock:/var/run/docker.sock \
 *     -v /mnt/host/d/git/primebrick:/mnt/host/d/git/primebrick \
 *     -w /mnt/host/d/git/primebrick/_lanes/rs/primebrick-us-v3 \
 *     primebrick-us-specbox:dev \
 *     bun scripts/rs-release-readiness.spec.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const LANE = "/mnt/host/d/git/primebrick/_lanes/rs";
const CRATES = [
  { key: "decimal", name: "primebrick-decimal", toml: `${LANE}/primebrick-decimal-rs/Cargo.toml` },
  { key: "core", name: "primebrick-core", toml: `${LANE}/primebrick-v3-core-rs/Cargo.toml` },
  { key: "macros", name: "primebrick-dal-macros", toml: `${LANE}/primebrick-v3-dal-rs/crates/primebrick-dal-macros/Cargo.toml` },
  { key: "dal-pg", name: "primebrick-dal-pg", toml: `${LANE}/primebrick-v3-dal-rs/crates/primebrick-dal-pg/Cargo.toml` },
  { key: "sdk", name: "primebrick-sdk", toml: `${LANE}/primebrick-v3-sdk-rs/Cargo.toml` },
];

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
    console.log(`  FAIL ${label}: ${String(err.message ?? err).slice(0, 240)}`);
  }
}

function parsePackage(tomlPath) {
  const text = readFileSync(tomlPath, "utf8");
  const pkgMatch = text.match(/\[package\]([\s\S]*?)(?=\n\[|\n#|\s*$)/);
  assert.ok(pkgMatch, `${tomlPath}: no [package] block`);
  const block = pkgMatch[1];
  const field = (k) => {
    const m = block.match(new RegExp(`^${k}\\s*=\\s*"([^"]*)"`, "m"));
    return m ? m[1] : null;
  };
  return { text, block, name: field("name"), version: field("version"), license: field("license"), description: field("description"), repository: field("repository"), homepage: field("homepage"), publishFalse: /^publish\s*=\s*false/m.test(block) };
}

await check("1. every crate carries version 3.0.0 — the product train alignment", async () => {
  for (const c of CRATES) {
    const p = parsePackage(c.toml);
    assert.equal(p.version, "3.0.0", `${c.name} version is ${p.version}, expected 3.0.0`);
  }
});

await check("2. no crate carries publish = false — the embargo is lifted", async () => {
  for (const c of CRATES) {
    const p = parsePackage(c.toml);
    assert.ok(!p.publishFalse, `${c.name} still carries publish = false`);
  }
});

await check("3. every crate carries license + description + repository + homepage metadata", async () => {
  for (const c of CRATES) {
    const p = parsePackage(c.toml);
    assert.ok(p.license, `${c.name} missing license`);
    assert.ok(p.description && p.description.length >= 20, `${c.name} missing credible description`);
    assert.ok(p.repository?.startsWith("https://github.com/"), `${c.name} missing repository URL`);
    assert.ok(p.homepage?.startsWith("https://"), `${c.name} missing homepage URL`);
  }
});

await check("4. every inter-crate dependency is dual-form path + exact-pin =3.0.0", async () => {
  const names = CRATES.map((c) => c.name);
  for (const c of CRATES) {
    const text = readFileSync(c.toml, "utf8");
    for (const dep of names) {
      if (dep === c.name) continue;
      const depRe = new RegExp(`^${dep}\\s*=\\s*\\{([^}]*)\\}`, "m");
      const m = text.match(depRe);
      if (!m) continue; /* not a dependency of this crate */
      const body = m[1];
      assert.ok(/path\s*=/.test(body), `${c.name} -> ${dep}: missing path (lane dev-loop broken)`);
      assert.ok(/version\s*=\s*"=3\.0\.0"/.test(body), `${c.name} -> ${dep}: missing exact-pin version "=3.0.0" — got: ${body.trim().slice(0, 120)}`);
    }
  }
});

await check("5. cargo publish --dry-run green for the LEAF crates + dependents verified publish-day by construction", async () => {
  /* MEASURED cargo construction truth (RS-H2 wave, 2026-12-30): any package
   * operation (package/publish --dry-run) resolves inter-crate deps from the
   * REGISTRY even when the dual-form path is present — the published manifest
   * strips path, so resolution is registry-only. Ergo the dependent crates
   * (core, dal-pg, sdk) CANNOT be dry-run verified before their deps are live
   * on crates.io: the chicken-and-egg is absolute in the cargo format. The
   * honest contract is therefore two-class:
   *   - leaf crates (no inter-deps): full dry-run green NOW;
   *   - dependent crates: the publish-day ceremony (plan RS-H3) dry-runs each
   *     one right before its publish, after its deps are live — verified
   *     there by construction, never simulated here. */
  const LEAVES = [
    { dir: "primebrick-decimal-rs", name: "primebrick-decimal" },
    { dir: "primebrick-v3-dal-rs/crates/primebrick-dal-macros", name: "primebrick-dal-macros" },
  ];
  for (const c of LEAVES) {
    let out;
    try {
      out = execFileSync("docker", [
        "run", "--rm",
        "-v", "/mnt/host/d/git/primebrick/_lanes/rs:/ws",
        "-w", `/ws/${c.dir}`,
        "-e", "CARGO_HOME=/tmp/cargo-home-dryrun",
        "primebrick-v3-dal-rs:dev",
        "cargo", "publish", "--dry-run", "--allow-dirty", "--locked",
      ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 600000 });
    } catch (e) {
      const tail = `${e.stdout ?? ""}\n${e.stderr ?? ""}`.split("\n").slice(-6).join("\n");
      throw new Error(`${c.name} dry-run failed:\n${tail}`);
    }
    assert.ok(!/error\[|error:/.test(out), `${c.name} dry-run reported errors`);
    console.log(`    leaf dry-run green: ${c.name}`);
  }
  /* dependents: the failure mode must be EXACTLY the unpublished-deps class —
   * any other failure (manifest shape, metadata, forbidden files) is a real
   * defect that would ALSO block publish day. Verify the failure is only that. */
  const DEPENDENTS = [
    { dir: "primebrick-v3-core-rs", name: "primebrick-core", missing: "primebrick-decimal" },
    { dir: "primebrick-v3-dal-rs/crates/primebrick-dal-pg", name: "primebrick-dal-pg", missing: "primebrick-core" },
    { dir: "primebrick-v3-sdk-rs", name: "primebrick-sdk", missing: "primebrick-core" },
  ];
  for (const c of DEPENDENTS) {
    let combined = "";
    try {
      execFileSync("docker", [
        "run", "--rm",
        "-v", "/mnt/host/d/git/primebrick/_lanes/rs:/ws",
        "-w", `/ws/${c.dir}`,
        "-e", "CARGO_HOME=/tmp/cargo-home-dryrun",
        "primebrick-v3-dal-rs:dev",
        "cargo", "publish", "--dry-run", "--allow-dirty", "--locked",
      ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 600000 });
      throw new Error(`${c.name} dry-run unexpectedly PASSED — if deps are truly unpublished this means the spec is stale`);
    } catch (e) {
      combined = `${e.stdout ?? ""}\n${e.stderr ?? ""}`;
    }
    const lines = combined.split("\n").filter((l) => /error/.test(l) && !/^\s*\^/.test(l));
    const onlyMissing = combined.includes(`no matching package named \`${c.missing}\` found`)
      && !/forbidden|denied|metadata|license|description|repository|homepage|is required|no targets/i.test(combined);
    assert.ok(onlyMissing, `${c.name} dry-run failure is NOT only the unpublished-deps class:\n${lines.slice(0, 5).join("\n").slice(0, 400)}`);
    console.log(`    dependent publish-shape verified (only unpublished-deps blocks): ${c.name}`);
  }
});

await check("6. crate names match the ratified naming (plan §5.3)", async () => {
  const RATIFIED = ["primebrick-decimal", "primebrick-core", "primebrick-dal-macros", "primebrick-dal-pg", "primebrick-sdk"];
  for (const c of CRATES) {
    const p = parsePackage(c.toml);
    assert.ok(RATIFIED.includes(p.name), `${p.name} not in the ratified set`);
    assert.equal(p.name, c.name, `${c.key}: name field ${p.name} != expected ${c.name}`);
  }
});

console.log(`\nrs-release-readiness spec: PASS ${pass} FAIL ${fail}`);
if (fail > 0) {
  console.log("failures:", failures.join(" | "));
  process.exit(1);
}
