/**
 * herald-guard-audit-i18n.test.mjs — T3 end-user contracts:
 *
 *  T3a — the two guard config entries speak human in the product UI, in
 *        every language the platform serves: translation rows exist for
 *        label+description of both entries across all 7 languages.
 *  T3b — a guard-blocked send leaves an audit trace: a sender_log row in
 *        status 'blocked' carrying recipients + error — and custody holds
 *        even here: the secret share never persists in that row, neither
 *        in the payload nor anywhere else.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";

function psql(sql) {
  return execSync(
    "docker exec -i primebrick-postgres-18 psql -U primebrick -d primebrick -v ON_ERROR_STOP=1 -qAt",
    { input: sql, encoding: "utf8", timeout: 15000 },
  ).trim();
}

const KEYS = [
  "herald.settings.config.outbound.restrict.label",
  "herald.settings.config.outbound.restrict.description",
  "herald.settings.config.outbound.whitelist.label",
  "herald.settings.config.outbound.whitelist.description",
];
const LANGS = ["en-GB", "en-US", "it-IT", "de-DE", "es-ES", "fr-FR", "pt-PT"];

test("T3a — guard config entries carry translations in every served language", () => {
  for (const key of KEYS) {
    for (const lang of LANGS) {
      const n = psql(`SELECT count(*) FROM herald.translations WHERE key = '${key}' AND language = '${lang}' AND deleted_at IS NULL`);
      assert.notEqual(n, "0", `missing translation ${key} [${lang}] — the UI falls back to the raw key`);
    }
  }
});

test("T3b — a guard-blocked send leaves an audit row, and custody holds inside it", async () => {
  const out = execSync("docker exec primebrick-herald-dev bun src/scripts/blocked-probe.ts 2>&1", {
    encoding: "utf8",
    timeout: 120000,
  });
  assert.match(out, /THREW:yes/, `the guard must throw in the caller's face — got: ${out.slice(-200)}`);
  // the audit row — end-user truth in the registry
  const rows = psql(
    `SELECT status || '|' || coalesce(recipients::text,'') FROM herald.sender_log WHERE recipients::text LIKE '%forbidden-example.com%' ORDER BY sent_at DESC NULLS LAST LIMIT 1`,
  );
  assert.ok(rows.length > 0, "an auditor must find the blocked attempt in sender_log — today the block leaves no trace");
  const [status] = rows.split("|");
  assert.equal(status, "blocked", `the audit row must be status=blocked, got ${status}`);
  // custody inside the audit row — the ceremony share must not persist anywhere
  const leak = psql(
    `SELECT count(*) FROM herald.sender_log WHERE recipients::text LIKE '%forbidden-example.com%' AND (request_payload::text LIKE '%T3BLOCKEDSECRET%' OR coalesce(interpolated_sent_message,'') LIKE '%T3BLOCKEDSECRET%')`,
  );
  assert.equal(leak, "0", "CUSTODY VIOLATION — the blocked audit row persists the secret share");
}, 180000);
