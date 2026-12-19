/**
 * assets-dev-exposure-launcher.mjs — self-healing dev exposure for the avalon
 * public-asset plane (arch-object-storage S-ASSETS, user-ratified dev anatomy
 * 2026-12-20: agnostic by construction, temporariness accepted in dev).
 *
 * One launcher, three duties:
 *   1. ensures the narrow filter (assets-dev-exposure-filter.mjs) is running —
 *      only serve_public_asset crosses the public boundary, everything else 404;
 *   2. starts a cloudflared quick tunnel over the filter and captures the
 *      ephemeral public URL from its output;
 *   3. once the URL is known, waits for postgres and REWRITES the
 *      public_assets_base_url (avalon) / assets_base_url (herald) config rows
 *      — every restart self-heals, new emails always carry the live URL.
 *
 * cloudflared is the reference tunnel because it needs NO account — any
 * developer machine runs it as-is. It is interchangeable: any mechanism that
 * exposes the filter publicly and writes the resulting base URL into the
 * config rows implements the same anatomy. See
 * avalon/docs/dev-guide/public-assets-dev-exposure.mdx.
 *
 * cloudflared binary resolution order:
 *   1. ASSETS_TUNNEL_CLOUDFLARED env var (full path)
 *   2. <workspace-root>/temp/cloudflared.exe (clone-aware sibling of this repo)
 * Download: https://github.com/cloudflare/cloudflared/releases (windows-amd64)
 *
 * Persistence: registered in the HKCU Run key as primebrick-assets-tunnel
 * (user-level logon autostart, no admin) — see the dev-guide page.
 */
import { spawn, execSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");
const WORKSPACE_ROOT = resolve(REPO_ROOT, "..");
const TEMP = resolve(WORKSPACE_ROOT, "temp");
const LOG_DIR = resolve(TEMP, "logs");
mkdirSync(LOG_DIR, { recursive: true });

const log = createWriteStream(resolve(LOG_DIR, "assets-dev-exposure-launcher.log"), { flags: "a" });
const say = (msg) => { log.write("[" + new Date().toISOString() + "] " + msg + "\n"); };

say("launcher start (committed copy, repo " + REPO_ROOT + ")");

// ── cloudflared binary resolution ────────────────────────────────────────
const candidates = [
  process.env.ASSETS_TUNNEL_CLOUDFLARED,
  resolve(TEMP, "cloudflared.exe"),
].filter(Boolean);
const cloudflared = candidates.find((p) => existsSync(p));
if (!cloudflared) {
  say("FATAL: cloudflared.exe not found — looked in: " + candidates.join(", "));
  say("download cloudflared-windows-amd64.exe from https://github.com/cloudflare/cloudflared/releases and place it at " + resolve(TEMP, "cloudflared.exe") + " (or set ASSETS_TUNNEL_CLOUDFLARED)");
  process.exit(1);
}

// ── 1. filter ────────────────────────────────────────────────────────────
async function filterUp() {
  try {
    const res = await fetch("http://127.0.0.1:3019/api/v1/actions/serve_public_asset?key=email/v1/logo-mail.png", { signal: AbortSignal.timeout(3000) });
    return res.status === 200 || res.status === 404 || res.status === 502;
  } catch { return false; }
}
if (await filterUp()) {
  say("filter already running - reusing");
} else {
  const filter = spawn("node", [resolve(SCRIPT_DIR, "assets-dev-exposure-filter.mjs")], { detached: true, stdio: "ignore" });
  filter.unref();
  say("filter spawned pid " + filter.pid);
}

// ── 2. cloudflared quick tunnel ──────────────────────────────────────────
const cf = spawn(cloudflared, ["tunnel", "--url", "http://127.0.0.1:3019", "--no-autoupdate"], { stdio: ["ignore", "pipe", "pipe"] });
cf.on("exit", (code) => { say("cloudflared EXITED code " + code + " - launcher terminating"); process.exit(code ?? 1); });

let tunnelUrl = null;
const urlRe = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;
const scan = (chunk) => {
  const text = chunk.toString();
  if (!tunnelUrl) {
    const m = text.match(urlRe);
    if (m) { tunnelUrl = m[0]; onTunnelUrl(tunnelUrl); }
  }
};
cf.stdout.on("data", scan);
cf.stderr.on("data", scan);
say("cloudflared spawned pid " + cf.pid + " binary " + cloudflared);

// ── 3. config self-heal ──────────────────────────────────────────────────
function psql(sql) {
  try {
    return execSync("docker exec -i primebrick-postgres-18 psql -U primebrick -d primebrick -v ON_ERROR_STOP=1 -qAt", { input: sql, encoding: "utf8", timeout: 15000 }).trim();
  } catch { return null; }
}

async function onTunnelUrl(url) {
  say("tunnel url captured: " + url);
  const base = url + "/api/v1/actions/serve_public_asset?key=";
  for (let attempt = 1; attempt <= 60; attempt++) {
    const probe = psql("SELECT 1");
    if (probe === "1") {
      psql("UPDATE avalon.config_entries SET value = '" + base + "' WHERE key = 'public_assets_base_url'");
      psql("UPDATE herald.config_entries SET value = '" + base + "' WHERE key = 'assets_base_url'");
      const check = psql("SELECT value FROM herald.config_entries WHERE key = 'assets_base_url'");
      if (check === base) { say("config self-healed: " + base); return; }
      say("config readback mismatch - retrying");
    }
    await new Promise((r) => setTimeout(r, 10000));
  }
  say("ERROR: config self-heal exhausted retries");
}
