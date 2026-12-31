/**
 * wave3-brick-enrollment.spec.mjs — END-USER contract of the wave-3 module
 * certification machinery (arch-module-certification.md §9.9): the trusted-key
 * registry + KMS runtime-key certification after proof.
 *
 * The 8 scenes, measured on the REAL stack (lane galahad container running
 * the wave-3 source, real NATS, real postgres, real redis mesh):
 *   1. genuine brick (trusted author + installed) → enrollment issued, the
 *      certificate verifies OFFLINE mathematically against the mesh-derived key
 *   2. untrusted author → enroll_untrusted_author
 *   3. trusted author but brick never installed → enroll_not_installed
 *   4. tampered manifest (1 byte) → enroll_bad_manifest
 *   5. registry row tampered in the DB (the shared-credential attacker) →
 *      row inert, enrollment rejected, corruption surfaced in audit detail
 *   6. revoked author → enrollment rejected
 *   7. every attempt audited in galahad.brick_enrollments with typed outcomes
 *   8. zero residue — the world byte-identical after teardown
 *
 * Driver shape: host-side orchestrator; every crypto/protocol step executes
 * INSIDE docker (lane container, never host installs) — temp-in-docker
 * doctrine. Scratch lives in the lane tree `.scratch-wave3/` (bind-visible
 * in-container) and dies in teardown.
 */
import { execFileSync, execSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";

const CTR = "galahad-py";
const SCRATCH_HOST = "D:/git/primebrick/_lanes/py/.scratch-wave3";
const IN_CTR = "/mnt/host/d/git/primebrick/_lanes/py/primebrick-us-v3/scripts";

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}
function sh(cmd, args) {
  return execFileSync(cmd, args, { encoding: "utf8", timeout: 120000 }).trim();
}
function shNoThrow(cmd, args) {
  try {
    return { ok: true, out: sh(cmd, args) };
  } catch (e) {
    return { ok: false, out: String((e.stdout ?? "") + (e.stderr ?? "")) };
  }
}
function inContainer(script, ...args) {
  // sh -c wrapper: Git Bash on Windows mangles /mnt/host/... paths passed as
  // plain docker-exec argv (MSYS path conversion) — a single shell string
  // travels untouched.
  const line = ["bun", `${IN_CTR}/${script}`, ...args].join(" ");
  return shNoThrow("docker", ["exec", CTR, "sh", "-c", line]);
}
function psql(sql) {
  return sh("docker", ["exec", "postgres", "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c", sql]);
}
function sleepSync(ms) {
  execSync(`node -e "setTimeout(()=>{},${ms})"`, { encoding: "utf8" });
}

function preflight() {
  const ps = shNoThrow("docker", ["inspect", CTR, "--format", "{{.State.Status}}"]);
  if (!ps.ok || ps.out.trim() !== "running") {
    console.log(`preflight: ${CTR} non in esecuzione — avvio via dev-stack lane`);
    sh("node", ["D:/git/primebrick/primebrick-workspace/scripts/dev-stack.mjs", "lane", "galahad", "py"]);
    sleepSync(12000);
  }
  // non-vacuous readiness: a deliberately malformed enrollment must earn a
  // TYPED rejection — never a timeout — proving the plaintext subscriber is
  // alive and answering.
  const deadline = Date.now() + 60000;
  for (;;) {
    const r = inContainer("wave3-enroll-driver.mjs", "probe");
    if (r.ok && r.out.includes("TYPED_REJECTION")) {
      console.log("preflight: service.enroll subscriber alive (typed rejection received)");
      return;
    }
    if (Date.now() > deadline) {
      throw new Error("preflight failed: no typed rejection from service.enroll within 60s — " + r.out.slice(-300));
    }
    sleepSync(2000);
  }
}

async function main() {
  const countAuthors = () => parseInt(psql("SELECT count(*) FROM galahad.trusted_author_keys") || "0", 10);
  const countBricks = () => parseInt(psql("SELECT count(*) FROM galahad.installed_bricks") || "0", 10);
  const before = { authors: countAuthors(), bricks: countBricks() };

  rmSync(SCRATCH_HOST, { recursive: true, force: true });
  preflight();

  // S1 — fixture world through the REAL wave-2 tool (keygen/sign/verify)
  const setup = inContainer("wave3-fixture-setup.mjs");
  record("S1 fixture keygen+sign via the real authoring tool", setup.ok && setup.out.includes("FIXTURE_READY"), setup.ok ? "" : setup.out.slice(-400));

  // S2 — registry seed through the signed write-path
  const seed = inContainer("wave3-registry-seed.mjs", "seed");
  record("S2 registry seed via the signed write-path", seed.ok && seed.out.includes("SEEDED"), seed.ok ? "" : seed.out.slice(-400));

  // SCENA 1 — happy path: issued + offline mathematical verification
  const happy = inContainer("wave3-enroll-driver.mjs", "enroll", "specbrick");
  const happyOk = happy.out.includes("ENROLL_ISSUED") && happy.out.includes("CERT_OFFLINE_VERIFIED");
  record("SCENA 1 genuine brick → certificate issued + offline verified", happyOk, happyOk ? "" : happy.out.slice(-400));

  // SCENA 2 — untrusted author
  const untrusted = inContainer("wave3-enroll-driver.mjs", "enroll", "evilbrick");
  record("SCENA 2 untrusted author → enroll_untrusted_author", untrusted.out.includes("REJECTED enroll_untrusted_author"), untrusted.out.slice(-250));

  // SCENA 3 — trusted author, brick never installed
  const ghost = inContainer("wave3-enroll-driver.mjs", "enroll", "ghostbrick");
  record("SCENA 3 not-installed brick → enroll_not_installed", ghost.out.includes("REJECTED enroll_not_installed"), ghost.out.slice(-250));

  // SCENA 4 — 1-byte-tampered manifest
  const tampered = inContainer("wave3-enroll-driver.mjs", "enroll-tampered", "specbrick");
  record("SCENA 4 tampered manifest → enroll_bad_manifest", tampered.out.includes("REJECTED enroll_bad_manifest"), tampered.out.slice(-250));

  // SCENA 4b — wave-4: broken proof-of-possession (genuine manifest, corrupt pop)
  const badpop = inContainer("wave3-enroll-driver.mjs", "enroll-badpop", "specbrick");
  record("SCENA 4b broken proof-of-possession → enroll_bad_pop", badpop.out.includes("REJECTED enroll_bad_pop"), badpop.out.slice(-250));
  // SCENA 5 — the shared-credential attacker forges a registry row by hand
  psql("UPDATE galahad.trusted_author_keys SET author_label = 'attacker-was-here' WHERE author_label = 'spec-author-a'");
  const corrupt = inContainer("wave3-enroll-driver.mjs", "enroll", "specbrick");
  const corruptRejected = corrupt.out.includes("REJECTED");
  const auditDetail = shNoThrow("docker", ["exec", "postgres", "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c",
    "SELECT coalesce(detail,'') FROM galahad.brick_enrollments WHERE outcome='rejected' ORDER BY created_at DESC LIMIT 1"]).out;
  record(
    "SCENA 5 hand-forged row → inert + rejection + corruption surfaced",
    corruptRejected && auditDetail.includes("registry_corrupt"),
    `rejected=${corruptRejected} audit='${auditDetail.slice(0, 110)}'`,
  );

  // repair for the next scenes — signed write-path again
  inContainer("wave3-registry-seed.mjs", "reseed-author");

  // SCENA 6 — revocation through the signed write-path
  inContainer("wave3-registry-seed.mjs", "revoke-author");
  const revoked = inContainer("wave3-enroll-driver.mjs", "enroll", "specbrick");
  record("SCENA 6 revoked author → enroll_untrusted_author", revoked.out.includes("REJECTED enroll_untrusted_author"), revoked.out.slice(-250));

  // SCENA 7 — the audit is integral: issued + every typed rejection present
  const outcomes = shNoThrow("docker", ["exec", "postgres", "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c",
    "SELECT outcome || ':' || coalesce(rejection_code,'-') FROM galahad.brick_enrollments WHERE created_at > now() - interval '30 minutes' ORDER BY created_at"]).out;
  const auditOk =
    outcomes.includes("issued:-") &&
    outcomes.includes("rejected:enroll_untrusted_author") &&
    outcomes.includes("rejected:enroll_not_installed") &&
    outcomes.includes("rejected:enroll_bad_manifest") &&
    outcomes.includes("rejected:enroll_bad_pop") &&
    outcomes.includes("rejected:enroll_malformed_request");
  record("SCENA 7 integral audit (issued + typed rejections in DB)", auditOk, outcomes.split("\n").join(" ").slice(0, 200));

  // SCENA 8 — zero residue: teardown, counts byte-identical, scratch gone
  inContainer("wave3-registry-seed.mjs", "teardown");
  rmSync(SCRATCH_HOST, { recursive: true, force: true });
  const after = { authors: countAuthors(), bricks: countBricks() };
  record(
    "SCENA 8 zero residue (registry counts + scratch)",
    after.authors === before.authors && after.bricks === before.bricks && !existsSync(SCRATCH_HOST),
    `authors ${before.authors}→${after.authors} bricks ${before.bricks}→${after.bricks}`,
  );

  const pass = results.filter((r) => r.ok).length;
  console.log(`\n${pass}/${results.length} PASS — ${results.length - pass} FAIL`);
  process.exit(results.length - pass > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error("spec infra failure:", e.message ?? e);
  process.exit(2);
});
