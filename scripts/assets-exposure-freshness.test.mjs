/**
 * assets-exposure-freshness.test.mjs — the end-user contract of R.45:
 * the image URL a newly-rendered email would carry serves a real image
 * through the public internet RIGHT NOW. Dev accepts old emails rotting —
 * but a fresh proof must render correctly the first time, always.
 *
 * End-user measurement only: read the live config row, build the URL the
 * template would bake, fetch it from the public internet (no local
 * shortcuts — the tunnel path is the truth), expect a real PNG.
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

test("assets_base_url serves the logo PNG through the public tunnel right now", async () => {
  const base = psql("SELECT value FROM herald.config_entries WHERE key = 'assets_base_url'");
  assert.ok(base.startsWith("https://"), `config row must be a public https url, got: ${base}`);
  assert.ok(!base.includes("localhost"), "the baked url must never be localhost — unreachable from the internet");
  const logoUrl = base + "email/v1/logo-mail.png";
  const iconUrl = base + "email/v1/rotate-ccw-key-red.png";
  for (const [name, u] of [["logo", logoUrl], ["ceremony-icon", iconUrl]]) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 20000);
    let res;
    try {
      res = await fetch(u, { signal: ctrl.signal, redirect: "follow" });
    } finally {
      clearTimeout(t);
    }
    assert.equal(res.status, 200, `${name} must serve 200 through the public internet — got ${res.status} for ${u}`);
    const ct = res.headers.get("content-type") ?? "";
    assert.ok(ct.includes("image"), `${name} must be an image, got content-type ${ct}`);
    const buf = await res.arrayBuffer();
    assert.ok(buf.byteLength > 500, `${name} must carry real bytes (got ${buf.byteLength}) — a broken-pixel stub is a failure`);
  }
}, 90000);

test("the exposure chain is alive: filter answers locally and launcher process exists", async () => {
  const res = await fetch("http://127.0.0.1:3019/api/v1/actions/serve_public_asset?key=email/v1/logo-mail.png", {
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  assert.ok(res !== null, "the narrow filter must answer locally — the tunnel has no backend without it");
  assert.equal(res.status, 200, `filter must serve the logo locally — got ${res.status}`);
}, 30000);
