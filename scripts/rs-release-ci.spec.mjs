#!/usr/bin/env bun
/**
 * rs-release-ci spec — RS-H3b end-user contract: pushing a numeric version
 * tag on a rust library repo publishes its crate(s) to crates.io with ZERO
 * stored tokens (OIDC trusted publishing, rust-lang/crates-io-auth-action).
 *
 * What this spec CAN certify before the first real tag: the workflows exist,
 * are contract-complete, validate clean under actionlint (pinned sha256),
 * carry no secrets, encode the correct per-repo crate mapping and ordering,
 * and their publish logic empirically executes green in dry-run mode.
 * What it CANNOT certify (honest residual): the full end-to-end requires the
 * per-crate Trusted Publisher config on crates.io (user manual step, web-only)
 * plus a real tag push — checkpoint deferred to the first real release.
 */
import { execSync, spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";

// Path duality (cs-lane measured contract): node fs reads use the
// container-local mount view; docker -v sources are interpreted by the
// daemon in ITS filesystem — Windows-style host paths accepted from linux
// clients. MSYS conversion is absent inside the container, strings pass as-is.
const IN_BOX = existsSync("/mnt/host/d/git/primebrick");
const LANE = IN_BOX
  ? "/mnt/host/d/git/primebrick/_lanes/rs"
  : "D:/git/primebrick/_lanes/rs";
const HOSTVIEW = "D:/git/primebrick";
const REPOS = {
  "primebrick-decimal-rs": { crates: ["primebrick-decimal"], roots: ["."] },
  "primebrick-v3-core-rs": { crates: ["primebrick-core"], roots: ["."] },
  "primebrick-v3-dal-rs": {
    crates: ["primebrick-dal-macros", "primebrick-dal-pg"],
    roots: ["crates/primebrick-dal-macros", "crates/primebrick-dal-pg"],
  },
  "primebrick-v3-sdk-rs": { crates: ["primebrick-sdk"], roots: ["."] },
};
const ACTIONLINT_VERSION = "1.7.12";
const ACTIONLINT_SHA256 =
  "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8";

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; failures.push(name); console.log(`  FAIL ${name}${detail ? " — " + detail : ""}`); }
}

// ── check 1: release.yml exists in every lib repo ─────────────────────────
{
  let missing = [];
  for (const repo of Object.keys(REPOS)) {
    if (!existsSync(`${LANE}/${repo}/.github/workflows/release.yml`)) missing.push(repo);
  }
  check("1. release.yml exists in all four lib repos", missing.length === 0, missing.join(","));
}

// ── check 2: contract elements in every workflow ──────────────────────────
{
  const need = [
    [/tags:\n(\s*#[^\n]*\n)*\s*-\s*"\[0-9\]\+\.\[0-9\]\+\.\[0-9\]\+"/, "numeric semver tag trigger"],
    [/id-token:\s*write/, "id-token: write permission (OIDC)"],
    [/rust-lang\/crates-io-auth-action@v1/, "official auth action"],
    [/CARGO_REGISTRY_TOKEN:\s*\$\{\{\s*steps\.auth\.outputs\.token\s*\}\}/, "token consumed from OIDC output"],
    [/Verify release invariant/, "release invariant step"],
    [/already exists/, "idempotent already-published handling"],
    [/--dry-run/, "dry-run verification before live upload"],
  ];
  const bad = [];
  for (const repo of Object.keys(REPOS)) {
    const p = `${LANE}/${repo}/.github/workflows/release.yml`;
    if (!existsSync(p)) { bad.push(repo + ":missing"); continue; }
    const src = readFileSync(p, "utf8");
    for (const [re, label] of need) if (!re.test(src)) bad.push(`${repo}:${label}`);
    if (/secrets\.[A-Z_]*TOKEN|secrets\.CARGO/i.test(src)) bad.push(`${repo}:stored-token-secret`);
  }
  check("2. contract elements present, zero stored-token secrets", bad.length === 0, bad.join(" | "));
}

// ── check 3: per-repo crate mapping + dal ordering + dep-await ────────────
{
  const bad = [];
  for (const [repo, meta] of Object.entries(REPOS)) {
    const p = `${LANE}/${repo}/.github/workflows/release.yml`;
    if (!existsSync(p)) { bad.push(repo + ":missing"); continue; }
    const src = readFileSync(p, "utf8");
    for (const c of meta.crates) if (!src.includes(c)) bad.push(`${repo}:crate ${c} absent`);
    for (const r of meta.roots) if (!src.includes(r)) bad.push(`${repo}:root ${r} absent`);
  }
  const dal = existsSync(`${LANE}/primebrick-v3-dal-rs/.github/workflows/release.yml`)
    ? readFileSync(`${LANE}/primebrick-v3-dal-rs/.github/workflows/release.yml`, "utf8") : "";
  if (dal) {
    const pm = dal.indexOf("publish crates/primebrick-dal-macros");
    const pp = dal.indexOf("publish crates/primebrick-dal-pg");
    if (!(pm >= 0 && pp > pm)) bad.push("dal-rs:macros publish command must precede dal-pg");
    // the shard is computed by await_dep (cut -c1-2/3-4) — the contract is
    // the awaiting behaviour, not a literal hardcoded URL.
    if (!/await_dep primebrick-dal-macros/.test(dal)) bad.push("dal-rs:index-wait for macros missing");
    if (!/cut -c1-2/.test(dal)) bad.push("dal-rs:shard computation missing");
  }
  const sdk = existsSync(`${LANE}/primebrick-v3-sdk-rs/.github/workflows/release.yml`)
    ? readFileSync(`${LANE}/primebrick-v3-sdk-rs/.github/workflows/release.yml`, "utf8") : "";
  if (sdk && !/await_dep primebrick-dal-pg/.test(sdk)) bad.push("sdk:dep-await for dal-pg missing");
  check("3. crate mapping, dal ordering, cross-repo dep-await correct", bad.length === 0, bad.join(" | "));
}

// ── check 4: actionlint clean on all four workflows ───────────────────────
{
  // The spec already runs inside the specbox — no docker-in-docker needed:
  // download the pinned binary, verify sha256, lint the files directly.
  const script = `
    cd /tmp
    node -e "
      const fs=require('fs');
      fetch('https://github.com/rhysd/actionlint/releases/download/v${ACTIONLINT_VERSION}/actionlint_${ACTIONLINT_VERSION}_linux_amd64.tar.gz')
        .then(r=>r.arrayBuffer()).then(b=>{fs.writeFileSync('/tmp/a.tgz',Buffer.from(b));console.log('DL-DONE')});
    " 2>/dev/null
    for i in 1 2 3 4 5 6 7 8; do [ -f /tmp/a.tgz ] && break; sleep 2; done
    echo "GOTSHA=$(sha256sum /tmp/a.tgz 2>/dev/null | cut -d' ' -f1)"
    tar xzf /tmp/a.tgz 2>/dev/null
    for r in primebrick-decimal-rs primebrick-v3-core-rs primebrick-v3-dal-rs primebrick-v3-sdk-rs; do
      f="${LANE}/$r/.github/workflows/release.yml"
      if [ -f "$f" ]; then
        rm -rf /tmp/wf-$r && mkdir -p /tmp/wf-$r/.github/workflows
        cp "$f" /tmp/wf-$r/.github/workflows/
        echo "LINTED:$r"
        (cd /tmp/wf-$r && /tmp/actionlint .github/workflows/release.yml 2>&1)
      fi
    done
  `;
  const ver = spawnSync("sh", ["-c", script], { encoding: "utf8", timeout: 120000 });
  const out = (ver.stdout || "") + (ver.stderr || "");
  const shaOk = out.includes(`GOTSHA=${ACTIONLINT_SHA256}`);
  // actionlint output lines look like ".github/workflows/release.yml:LINE:COL: message [kind]"
  const lintErrors = out.split("\n").filter((l) => /release\.yml:\d+:\d+:/.test(l));
  // positive evidence required: four LINTED markers — absence of lint errors
  // is indistinguishable from absence of files (vacuous-pass trap).
  const lintedCount = (out.match(/LINTED:/g) || []).length;
  if (!shaOk) check("4. actionlint clean (pinned sha256)", false, "toolchain sha mismatch — refusing unverified binary");
  else check("4. actionlint clean on all four workflows", lintedCount === 4 && lintErrors.length === 0,
    `linted=${lintedCount}/4 ` + lintErrors.slice(0, 2).join(" ;; "));
}

// ── check 5: publish logic executes green in dry-run (decimal, fast leaf) ─
{
  const wfPath = `${LANE}/primebrick-decimal-rs/.github/workflows/release.yml`;
  if (!existsSync(wfPath)) {
    check("5. publish logic dry-run execution (decimal leaf)", false, "workflow missing");
  } else {
    const probe = spawnSync("docker", [
      "run", "--rm",
      "-v", HOSTVIEW + ":/ws",
      "-v", "primebrick-rs-chain-targets:/cargo-targets",
      "-e", "CARGO_TARGET_DIR=/cargo-targets/h3b-dryrun",
      "-w", "/ws/_lanes/rs/primebrick-decimal-rs",
      "primebrick-v3-dal-rs:dev",
      "bash", "-c",
      // the same publish_crate shape the workflow runs, dry-run arm only
      `set -e; cargo publish --dry-run 2>&1 | tail -2`,
    ], { encoding: "utf8", timeout: 300000, shell: false });
    const out = (probe.stdout || "") + (probe.stderr || "");
    check("5. publish logic dry-run execution green (decimal leaf)",
      probe.status === 0 && out.includes("aborting upload due to dry run"),
      out.split("\n").slice(-3).join(" | "));
  }
}

console.log(`\nrs-release-ci spec: PASS ${pass} FAIL ${fail}`);
process.exit(fail ? 1 : 0);
