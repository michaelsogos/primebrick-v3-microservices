import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const docPath = join(repoRoot, "docs", "dev-guide", "authentication.mdx");

// Row 12 of security-auth-bruteforce-hardening: the paste-filtering exclusion
// is a CLOSED decision (plan § Opzione G, web research MDN/W3C/NIST ratified in
// TIC). This spec is the regression guard: the dev-guide page must carry the
// rationale permanently, so the question never comes back.

const text = readFileSync(docPath, "utf8");

test("R12.1 — the page carries a section explaining why client-side paste filtering is NOT implemented", () => {
  assert.match(
    text,
    /^#{2,3}\s.*paste filtering/im,
    "authentication.mdx must contain a heading about paste filtering",
  );
  assert.match(
    text,
    /not implemented|do not implement|deliberately|intentionally|never implement/i,
    "the section must state the exclusion is deliberate",
  );
});

test("R12.2 — the section carries the four ratified evidence points", () => {
  assert.match(
    text,
    /will not affect the contents|synthetic events? .{0,80}(not|never|don't).{0,80}(fill|mutate|affect)/is,
    "evidence 1: W3C — synthetic dispatched events do not fill fields",
  );
  assert.match(
    text,
    /isTrusted.{0,120}(true|automation|CDP|Playwright|Selenium)/is,
    "evidence 2: automation frameworks produce isTrusted:true events — bypass is free",
  );
  assert.match(
    text,
    /\.value|set the value directly|no events at all/i,
    "evidence 3: real bots set .value directly — zero events to filter",
  );
  assert.match(
    text,
    /NIST SP 800-63B|password managers?/i,
    "evidence 4: paste blocking is an explicit anti-pattern (NIST SP 800-63B) and harms password managers",
  );
});

test("R12.3 — the section points to the real defense: server-side dual-bucket rate limiting", () => {
  assert.match(
    text,
    /paste filtering[\s\S]{0,2000}rate limit/i,
    "after the exclusion rationale the page must reference server-side rate limiting as the real defense",
  );
  assert.match(
    text,
    /paste filtering[\s\S]{0,2000}traffic/i,
    "the section must reference the SDK traffic capability",
  );
});

test("R12.4 — the stale infra-level rate-limiting claim is corrected to the application-level truth", () => {
  assert.equal(
    text.includes("IP rate limiting for public endpoints is configured at the infra level"),
    false,
    "stale pre-S5 claim must be gone — enforcement is application-level (SDK traffic capability), not infra-level",
  );
  assert.match(
    text,
    /rate limit.{0,200}(application|SDK|route factory|traffic)/is,
    "the corrected line must describe application-level enforcement",
  );
});
