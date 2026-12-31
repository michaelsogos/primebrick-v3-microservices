/**
 * wave4-registration-verification.spec.mjs — END-USER contract of the wave-4
 * verification consumption slice (arch-module-certification.md §11.5): the
 * lancelot lifecycle subscriber verifies the brick-runtime certificate +
 * payload proof at registration and heartbeat, offline mathematically.
 *
 * Scenes measured on the REAL stack (lane lancelot-py container running the
 * lane source, lane galahad-py for enrollment, real NATS/PG/redis):
 *   1. genuine certified brick → register accepted AND row certified+detail
 *   2. corrupted payload signature → registration REJECTED typed, row untouched
 *   3. half proof (certificate without signature) → REJECTED, row untouched
 *   4. no proof at all → accepted observe-mode, row flagged uncertified
 *   5. corrupted heartbeat → liveness frozen; genuine heartbeat → advances
 *   6. zero residue — the world byte-identical after teardown
 *
 * Architecture (ledger 11.6 root-cause): the sdk src graph import costs ~58s
 * per process inside the lane container — so ALL scenes run in ONE driver
 * process (wave4-scenes-driver.mjs) emitting FACT lines; fixture+seed run
 * as separate proven raw scripts. In-container `timeout` wrappers are
 * load-bearing: host-side kills never propagate into the container.
 *
 * RED at writing: verification does not exist — corrupt/half proofs are
 * accepted today, no certified column exists.
 */
import { execFileSync, execSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";

const CTR = "lancelot-py";
const SCRATCH3_HOST = "D:/git/primebrick/_lanes/py/.scratch-wave3";
const SCRATCH4_HOST = "D:/git/primebrick/_lanes/py/.scratch-wave4";
const IN_CTR = "/mnt/host/d/git/primebrick/_lanes/py/primebrick-us-v3/scripts";

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}
function sh(cmd, args) {
  return execFileSync(cmd, args, { encoding: "utf8", timeout: 240000 }).trim();
}
function shNoThrow(cmd, args, timeout = 240000) {
  try {
    return { ok: true, out: sh(cmd, args) };
  } catch (e) {
    return { ok: false, out: String((e.stdout ?? "") + (e.stderr ?? "")) };
  }
}
/** raw in-container script execution — in-container timeout is load-bearing
 *  (host kills never propagate). Bun import of the sdk graph pays ~58s once
 *  per process, so timeouts budget generously. */
function inContainer(script, ...args) {
  const line = ["timeout 420 bun", `${IN_CTR}/${script}`, ...args].join(" ");
  return shNoThrow("docker", ["exec", CTR, "sh", "-c", line], 460000);
}
function psql(sql) {
  return shNoThrow("docker", ["exec", "postgres", "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c", sql]).out;
}

function preflight() {
  const ps = shNoThrow("docker", ["inspect", CTR, "--format", "{{.State.Status}}"]);
  if (!ps.ok || ps.out.trim() !== "running") {
    throw new Error(`preflight failed: ${CTR} not running — start the lane first (dev-stack lane lancelot py)`);
  }
  console.log("preflight: lane container alive");
}

const countAuthors = () => parseInt(psql("SELECT count(*) FROM galahad.trusted_author_keys") || "0", 10);
const countBricks = () => parseInt(psql("SELECT count(*) FROM galahad.installed_bricks") || "0", 10);
const countProbeRows = () => parseInt(psql("SELECT count(*) FROM public.service_registry WHERE code='wave4probe'") || "0", 10);

function parseFacts(out) {
  const facts = {};
  for (const line of out.split("\n")) {
    const t = line.trim();
    if (!t.startsWith("FACT ")) continue;
    try {
      const f = JSON.parse(t.slice(5));
      facts[f.step] = f;
    } catch { /* partial line — ignore */ }
  }
  return facts;
}

async function main() {
  rmSync(SCRATCH4_HOST, { recursive: true, force: true });
  rmSync(SCRATCH3_HOST, { recursive: true, force: true });

  preflight();

  // teardown-first: residue from any prior interrupted or manual run must
  // never contaminate the measurement — the seed write-path is insert-once
  // by design. The zero-residue census is captured AFTER this cleanup.
  inContainer("wave3-registry-seed.mjs", "teardown");
  psql("DELETE FROM public.service_registry WHERE code='wave4probe'");
  const before = { authors: countAuthors(), bricks: countBricks(), probe: countProbeRows() };

  // S1 — fixture world through the REAL wave-2 authoring tool
  const setup = inContainer("wave3-fixture-setup.mjs");
  record("S1 fixture keygen+sign via the real authoring tool", setup.ok && setup.out.includes("FIXTURE_READY"), setup.ok ? "" : setup.out.slice(-300));

  // S2 — registry seed through the signed write-path
  const seed = inContainer("wave3-registry-seed.mjs", "seed");
  record("S2 registry seed via the signed write-path", seed.ok && seed.out.includes("SEEDED"), seed.ok ? "" : seed.out.slice(-300));

  // S3+scenes — ONE driver process: enrollment, all scenes, all DB probes
  const run = inContainer("wave4-scenes-driver.mjs");
  const facts = parseFacts(run.out);

  // S3 — genuine enrollment: the runtime identity is born (keypair+cert)
  record("S3 genuine enrollment → certificate issued", facts.enroll?.issued === true, JSON.stringify(facts.enroll ?? run.out.slice(-200)));

  if (facts.probe?.typed !== true) {
    console.log("WARN  pinned probe did not earn typed rejection — deliverability suspect: " + JSON.stringify(facts.probe ?? {}));
  }

  // SCENA 1 — valid proof: accepted AND certified in the registry row
  const s1 = facts.scene1;
  const certifiedOk = s1 && JSON.stringify(s1.reply ?? {}).includes('"registered":true')
    && s1.row && s1.row.certified === true
    && s1.row.certification_detail && typeof (s1.row.certification_detail.module_code ?? null) === "string";
  record(
    "SCENA 1 valid proof → registered + row certified with detail",
    certifiedOk === true,
    `reply=${JSON.stringify(s1?.reply ?? s1?.error ?? null)} certified=${s1?.row?.certified} detail=${JSON.stringify(s1?.row?.certification_detail ?? null).slice(0, 140)}`,
  );

  // SCENA 2 — corrupted signature: typed rejection, row untouched
  const s2 = facts.scene2;
  const rep2 = JSON.stringify(s2?.reply ?? {});
  const corruptRejected = rep2.includes('"registered":false') && rep2.includes("CERTIFICATION_PROOF_INVALID");
  const rowUntouched2 = s2?.row && s1?.row && JSON.stringify(s2.row.certification_detail) === JSON.stringify(s1.row.certification_detail) && s2.row.certified === true;
  record(
    "SCENA 2 corrupted signature → typed rejection + row untouched",
    corruptRejected && rowUntouched2 === true,
    `reply=${rep2.slice(0, 140)} row_same=${rowUntouched2}`,
  );

  // SCENA 3 — half proof: typed rejection, row untouched
  const s3f = facts.scene3;
  const rep3 = JSON.stringify(s3f?.reply ?? {});
  const halfRejected = rep3.includes('"registered":false') && rep3.includes("CERTIFICATION_PROOF_INVALID");
  const rowUntouched3 = s3f?.row && s1?.row && JSON.stringify(s3f.row.certification_detail) === JSON.stringify(s1.row.certification_detail) && s3f.row.certified === true;
  record(
    "SCENA 3 half proof (cert without signature) → typed rejection + row untouched",
    halfRejected && rowUntouched3 === true,
    `reply=${rep3.slice(0, 140)} row_same=${rowUntouched3}`,
  );

  // SCENA 4 — no proof: accepted observe-mode, row flagged uncertified
  const s4 = facts.scene4;
  const rep4 = JSON.stringify(s4?.reply ?? {});
  const absentOk = rep4.includes('"registered":true') && s4?.row && s4.row.certified === false;
  record(
    "SCENA 4 no proof → registered observe-mode + row uncertified",
    absentOk === true,
    `reply=${rep4.slice(0, 120)} certified=${s4?.row?.certified}`,
  );

  // SCENA 5 — corrupted heartbeat frozen, genuine advances
  const s5 = facts.scene5;
  const frozen = s5 && s5.stamp0 && s5.after_bad === s5.stamp0;
  const advanced = s5 && s5.stamp0 && s5.after_good && s5.after_good !== s5.stamp0;
  record(
    "SCENA 5 corrupted heartbeat frozen + genuine heartbeat advances liveness",
    frozen === true && advanced === true,
    `frozen=${frozen} advanced=${advanced} stamp0=${s5?.stamp0} bad=${s5?.after_bad} good=${s5?.after_good}`,
  );

  // SCENA 6 — zero residue
  psql("DELETE FROM public.service_registry WHERE code='wave4probe'");
  inContainer("wave3-registry-seed.mjs", "teardown");
  rmSync(SCRATCH3_HOST, { recursive: true, force: true });
  rmSync(SCRATCH4_HOST, { recursive: true, force: true });
  const after = { authors: countAuthors(), bricks: countBricks(), probe: countProbeRows() };
  record(
    "SCENA 6 zero residue (registry counts + probe rows + scratch)",
    after.authors === before.authors && after.bricks === before.bricks && after.probe === before.probe
      && !existsSync(SCRATCH3_HOST) && !existsSync(SCRATCH4_HOST),
    `authors ${before.authors}→${after.authors} bricks ${before.bricks}→${after.bricks} probe ${before.probe}→${after.probe}`,
  );

  const pass = results.filter((r) => r.ok).length;
  console.log(`\n${pass}/${results.length} PASS — ${results.length - pass} FAIL`);
  process.exit(results.length - pass > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error("spec infra failure:", e.message ?? e);
  process.exit(2);
});
