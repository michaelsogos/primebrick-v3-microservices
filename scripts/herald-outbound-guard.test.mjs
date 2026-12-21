/**
 * herald-outbound-guard — the outbound domain policy, end-user contract.
 *
 * User directive 2026-12-21 (post-Brevo-incident): test/development mail must
 * never again reach a real provider with fabricated recipients — protection by
 * CONSTRUCTION, never by luck (the dead API key was luck). The guard lives in
 * acceptSend — the single entry every send passes through — driven by herald
 * config entries: outbound_restrict_to_whitelist (default TRUE) +
 * outbound_domain_whitelist (default primebrick.dev).
 *
 * End-user truths measured (never the mechanism):
 *  1. STATIC — the guard exists in the accept path and the config keys are
 *     declared; defaults restrict to primebrick.dev.
 *  2. LIVE — a send to a fabricated external domain is rejected by the GUARD
 *     (loud, explicit error) and never reaches the provider stage; a send to
 *     a primebrick.dev recipient passes the guard (measurable because the
 *     dead-Brevo-key failure is a DIFFERENT error — provider-stage proof).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const SRC = new URL("../herald/src/services/email-service.ts", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");

const docker = (...args) => {
  try {
    return { ok: true, out: execFileSync("docker", args, { encoding: "utf8", timeout: 60000 }) };
  } catch (err) {
    return { ok: false, out: String(err.stdout ?? ""), err: String(err.stderr ?? err.message) };
  }
};

test("static — the guard and its config keys exist in the accept path", () => {
  const src = readFileSync(SRC, "utf8");
  assert.match(src, /outbound_restrict_to_whitelist/, "config key outbound_restrict_to_whitelist must be declared");
  assert.match(src, /outbound_domain_whitelist/, "config key outbound_domain_whitelist must be declared");
  assert.match(src, /enforceOutboundDomainPolicy|guardOutboundRecipients|assertOutboundDomain/, "the guard function must exist");
  const acceptIdx = src.indexOf("async acceptSend");
  const guardIdx = Math.max(src.indexOf("enforceOutboundDomainPolicy"), src.indexOf("guardOutboundRecipients"), src.indexOf("assertOutboundDomain"));
  assert.ok(guardIdx > 0 && acceptIdx > 0, "both guard and acceptSend must exist");
  // the guard is enforced INSIDE acceptSend — before the provider stage:
  // measured structurally by the guard being invoked within acceptSend's body
  const acceptBody = src.slice(acceptIdx);
  assert.match(acceptBody.slice(0, 3000), /enforceOutboundDomainPolicy|guardOutboundRecipients|assertOutboundDomain/, "acceptSend must invoke the guard");
});

test("live — fabricated external recipient is blocked by the guard; primebrick.dev passes to the provider stage", () => {
  const probe = docker(
    "exec", "primebrick-herald-dev", "bun", "src/scripts/outbound-guard-probe.ts",
  );
  const out = (probe.out + (probe.err ?? "")).trim();
  const probeResultLine = out.split("\n").find((l) => l.startsWith("PROBE-RESULTS ")) ?? "";
  const jsonLine = probeResultLine.replace("PROBE-RESULTS ", "");
  assert.ok(jsonLine !== "", `probe must emit results — raw: ${out.slice(0, 400)}`);
  const results = JSON.parse(jsonLine);

  // THE GUARD TRUTH: the fake domain dies with the guard's own loud error —
  // and crucially NOT with the provider's error (proof it never got there).
  assert.match(results.fake, /outbound|whitelist|domain|not allowed|policy/i, `fake-domain send must fail with the guard error — got: ${results.fake}`);
  assert.doesNotMatch(results.fake, /unauthorized|Brevo API/i, `fake-domain send must NEVER reach the provider — got: ${results.fake}`);

  // THE PASS-THROUGH TRUTH: primebrick.dev passes the guard — it may still
  // fail downstream (dead Brevo key in dev) but with the PROVIDER's error,
  // which is the proof it traveled past the guard.
  assert.doesNotMatch(results.owned, /outbound|whitelist|not allowed|policy/i, `owned-domain send must pass the guard — got: ${results.owned}`);
});
