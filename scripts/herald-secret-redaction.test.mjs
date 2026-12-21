/**
 * herald-secret-redaction — the uniform custody-hygiene contract, end-user truth:
 *
 *   "whatever template declares a variable secret, the sender_log copy of a
 *    terminal row carries NO trace of that value — not in the interpolated
 *    body, not in the request payload — while non-secret values stay fully
 *    auditable. The email actually sent stays intact."
 *
 * The hole it closes (measured 2026-12-21): 77 historical rows carry Shamir
 * shares in plaintext — the copy that saved the platform once is exactly the
 * copy production custody forbids. Uniform architecture: declared-per-template,
 * never hardcoded names; covers every template present and future.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";

const PROBE_SECRET = "PROBESECRET7x9q2mK4vN8wL1zR5tY3uI6oP0aSdFgHj";

function psql(sql) {
  return execSync(
    `docker exec primebrick-postgres-18 psql -U primebrick -d primebrick -t -A -c "${sql.replace(/"/g, '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
}

test("terminal sender_log rows carry no secret-variable value anywhere — non-secret values stay auditable", async () => {
  // drive the real send path inside the herald container
  const out = execSync("docker exec primebrick-herald-dev bun run src/scripts/redaction-probe.ts 2>&1", { encoding: "utf8", timeout: 60000 });
  assert.match(out, /REDACT-PROBE success=true/, `the real send must succeed — got: ${out.slice(-200)}`);

  // the terminal row — measured from the real DB, as the auditor sees it
  await new Promise((r) => setTimeout(r, 2000));
  const row = psql(
    `SELECT coalesce(interpolated_sent_message,'') || '‖' || coalesce(request_payload::text,'') FROM herald.sender_log WHERE request_id LIKE 'redactprobe%' ORDER BY sent_at DESC NULLS LAST LIMIT 1`
  );
  assert.ok(row.length > 10, "the sender_log row must exist");

  assert.ok(
    !row.includes(PROBE_SECRET),
    "CUSTODY VIOLATION: the secret share value must not persist anywhere in the terminal row — neither interpolated body nor request payload",
  );
  assert.ok(
    row.includes("847291"),
    "the non-secret confirmation code must remain fully auditable — redaction is surgical, never a blanket wipe",
  );
  assert.match(row, /\[redacted\]/i, "the redaction marker must show where the secret was — audit honesty, not silent absence");
});
