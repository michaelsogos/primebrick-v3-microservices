/**
 * wave4-rs-brick-certification.spec.mjs — the RS-LANE port (RS-W77 batch-c).
 * wave4-python-brick-certification.spec.mjs — the END-USER contract of the
 * wave-4 closeout (arch-module-certification.md §12, directive "wave piu'
 * ampie"): the rust brick is a certified citizen of the fabric.
 *
 * What the user gets when this is green:
 *   - the wire contract of certification is language-neutral EXTRACTED
 *     truth (canonical-json + brick-certification golden vectors), and the
 *     rust implementation passes them byte-exact in the dev container
 *   - the real boilerplate brick — signed with the real authoring tool,
 *     installed through the signed write-path — boots, enrolls itself,
 *     and its registration in lancelot is certified=true
 *   - the enrollment is audited in galahad
 *   - a cert-theft impostor (valid certificate, wrong key) is rejected
 *     typed and the real brick row is untouched
 *
 * Scenes:
 *   CONF-A  canonical-json rust conformance — zero failures
 *   CONF-B  brick-certification rust conformance — zero failures
 *   SETUP-1 pilot sign+install through the real tooling (idempotent)
 *   SETUP-2 brick restart through the governed lane recreation when needed
 *   LIVE-1  service_registry boilerplate certified=true + detail (poll)
 *   LIVE-2  galahad.brick_enrollments audit row for boilerplate
 *   LIVE-3  cert-theft impostor → typed rejection, real row untouched
 *   ZERO    probe residue cleaned (the INSTALLATION persists by design —
 *           installing a brick is a real act, never test scaffolding)
 *
 * RED at writing: surfaces/testees/port do not exist, the brick boots
 * uncertified. Harness architecture per ledger 11.6: one in-container
 * process per driver, in-container timeouts, host orchestrator judges FACTs.
 */
import { execFileSync, execSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";

const CTR = "lancelot-rs";
const BRICK_CTR = "rs-boilerplate-rs";
const IN_CTR = "/mnt/host/d/git/primebrick/_lanes/rs/primebrick-us-v3/scripts";
const FABRIC_SPEC = "D:/git/primebrick/_lanes/rs/primebrick-v3-fabric-spec-rs";
const WORKSPACE = "D:/git/primebrick/_lanes/rs/primebrick-workspace";
const SCRATCH_PILOT = "D:/git/primebrick/_lanes/rs/.scratch-wave4-rs-pilot";

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}
function shNoThrow(cmd, args, timeout = 240000, opts = {}) {
  try {
    return { ok: true, out: execFileSync(cmd, args, { encoding: "utf8", timeout, ...opts }).trim() };
  } catch (e) {
    return { ok: false, out: String((e.stdout ?? "") + (e.stderr ?? "")) };
  }
}
function inContainer(script, ...args) {
  const line = ["timeout 420 bun", `${IN_CTR}/${script}`, ...args].join(" ");
  return shNoThrow("docker", ["exec", CTR, "sh", "-c", line], 460000);
}
function psql(sql) {
  return shNoThrow("docker", ["exec", "postgres", "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c", sql]).out;
}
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

function preflight() {
  for (const c of [CTR, BRICK_CTR]) {
    const ps = shNoThrow("docker", ["inspect", c, "--format", "{{.State.Status}}"]);
    if (!ps.ok || ps.out.trim() !== "running") {
      throw new Error(`preflight failed: ${c} not running — start the lane first`);
    }
  }
  console.log("preflight: lane containers alive");
}

/** conformance measurement through the governed harness — rust testee in
 *  the pinned dev container per doctrine; exit 0 means zero failures. */
function conformance(surface) {
  const report = `harness/out/report-${surface}-rs.json`;
  const run = shNoThrow("bun", [
    "harness/run.ts", `golden/${surface}/vectors.json`,
    `harness/testees/rs/${surface}.rs`, report,
  ], 300000, { cwd: FABRIC_SPEC });
  return run;
}

function brickRow() {
  const out = psql("SELECT certified, certification_detail FROM public.service_registry WHERE code='boilerplate' LIMIT 1");
  if (!out) return null;
  const [certified, detail] = out.split("|");
  return { certified: certified === "t", detail };
}

async function main() {
  preflight();

  // ── CONF scenes — the language-neutral contract conformance ──────────
  const confA = conformance("canonical-json");
  record("CONF-A canonical-json rust conformance zero failures", confA.ok, confA.ok ? "" : confA.out.slice(-240));

  const confB = conformance("brick-certification");
  record("CONF-B brick-certification rust conformance zero failures", confB.ok, confB.ok ? "" : confB.out.slice(-240));

  // ── SETUP-1 — pilot sign + install through the real tooling ──────────
  const setup = inContainer("wave4-rs-pilot-setup.mjs");
  const setupFacts = parseFacts(setup.out);
  record(
    "SETUP-1 pilot signed by the real tool + installed via signed write-path",
    setup.ok && setup.out.includes("PILOT_SETUP_DONE") && setupFacts.setup?.artifact_hash?.length === 64,
    setup.ok ? `hash=${(setupFacts.setup?.artifact_hash ?? "").slice(0, 16)} install=${setupFacts.setup?.install_action}` : setup.out.slice(-240),
  );

  // ── SETUP-2 — brick restart when the running boot predates the manifest ──
  // The enrollment loop starts at boot only when the manifest is present.
  // Restart is needed iff the brick row is missing/uncertified — the
  // governed path is the dev-stack lane recreation, never docker restart.
  const rowBefore = brickRow();
  let restarted = false;
  if (!rowBefore || rowBefore.certified !== true) {
    const rec = shNoThrow("node", ["scripts/dev-stack.mjs", "lane", "rs-boilerplate", "rs"], 300000, { cwd: WORKSPACE });
    restarted = rec.ok;
    if (!rec.ok) console.log("WARN  lane recreation output: " + rec.out.slice(-300));
  }
  record("SETUP-2 brick (re)booted through governed lane recreation when needed", restarted || (rowBefore && rowBefore.certified === true), restarted ? "recreated" : "already certified — no restart needed");

  // ── LIVE-1 — certified registration, bounded poll (enrollment in-flight) ──
  const deadline = Date.now() + 120000;
  let row = null;
  while (Date.now() < deadline) {
    row = brickRow();
    if (row && row.certified === true) break;
    await new Promise((r) => setTimeout(r, 4000));
  }
  const detailOk = row && row.detail && row.detail.includes("boilerplate") && row.detail.includes("key_fingerprint");
  record(
    "LIVE-1 boilerplate registration certified=true with detail",
    row !== null && row.certified === true && detailOk === true,
    `certified=${row?.certified} detail=${(row?.detail ?? "null").slice(0, 140)}`,
  );

  // ── LIVE-2 — enrollment audit in galahad ──
  const auditCount = parseInt(psql("SELECT count(*) FROM galahad.brick_enrollments WHERE module_code='boilerplate' AND outcome='issued'") || "0", 10);
  record("LIVE-2 enrollment audited in galahad (outcome issued)", auditCount >= 1, `audit rows=${auditCount}`);

  // ── LIVE-3 — cert-theft impostor rejected, real row untouched ──
  const imp = inContainer("wave4-rs-impostor-driver.mjs");
  const impFacts = parseFacts(imp.out);
  const theft = impFacts.cert_theft;
  const theftReply = JSON.stringify(theft?.reply ?? {});
  const theftRejected = theftReply.includes('"registered":false') && theftReply.includes("CERTIFICATION_PROOF_INVALID");
  record(
    "LIVE-3 cert-theft impostor → typed rejection + real row untouched",
    impFacts.impostor_enroll?.issued === true && theftRejected && theft?.row_untouched === true,
    `reply=${theftReply.slice(0, 140)} untouched=${theft?.row_untouched}`,
  );

  // ── ZERO — probe residue: the spec itself writes nothing outside the
  // installation (permanent by design) and the assembly scratch (lane infra).
  // The witness: no impostor rows ever landed on the brick identity.
  const impostorRows = parseInt(psql("SELECT count(*) FROM public.service_registry WHERE code='boilerplate' AND instance_id LIKE 'impostor-%'") || "0", 10);
  record("ZERO residue — no impostor rows, installation persists by design", impostorRows === 0, `impostor rows=${impostorRows}`);

  const pass = results.filter((r) => r.ok).length;
  console.log(`\n${pass}/${results.length} PASS — ${results.length - pass} FAIL`);
  process.exit(results.length - pass > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error("spec infra failure:", e.message ?? e);
  process.exit(2);
});
