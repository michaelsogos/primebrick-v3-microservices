/**
 * assets-dev-exposure-launcher.mjs — self-healing dev exposure for the avalon
 * public-asset plane (arch-object-storage S-ASSETS, user-ratified dev anatomy
 * 2026-12-20: agnostic by construction, temporariness accepted in dev).
 *
 * One launcher, four duties:
 *   1. ensures the narrow filter (assets-dev-exposure-filter.mjs) is running —
 *      only serve_public_asset crosses the public boundary, everything else 404;
 *   2. owns the cloudflared quick tunnel LIFECYCLE — spawns it, logs its output
 *      (temp/logs/assets-dev-exposure-cloudflared.log), respawns it on death;
 *   3. once the ephemeral URL is known, rewrites the public_assets_base_url
 *      (avalon) / assets_base_url (herald) config rows — every restart self-heals;
 *   4. VERIFIES end-to-end that the tunnel actually serves the real logo through
 *      the public internet (R.45 — process liveness is NOT tunnel health: a
 *      quick tunnel whose edge never registered leaves a dead URL in config
 *      forever, and every proof mail renders broken). A tunnel that never
 *      becomes publicly reachable is killed and replaced — the heal is complete
 *      only when the bytes cross the public boundary.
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
const cfLog = createWriteStream(resolve(LOG_DIR, "assets-dev-exposure-cloudflared.log"), { flags: "a" });
const say = (msg) => { log.write("[" + new Date().toISOString() + "] " + msg + "\n"); };

say("launcher start (committed copy, repo " + REPO_ROOT + ")");

// ── cloudflared binary resolution ──────────────────────────────
const candidates = [
  process.env.ASSETS_TUNNEL_CLOUDFLARED,
  resolve(TEMP, "cloudflared.exe"),
].filter(Boolean);
const cloudflared = candidates.find((p) => existsSync(p));
if (!cloudflared) {
  say("FATAL: cloudflared.exe not found — looked in: " + candidates.join(", "));
  process.exit(1);
}

// ── psql helper ────────────────────────────────────────────────
function psql(sql) {
  try {
    return execSync("docker exec -i primebrick-postgres-18 psql -U primebrick -d primebrick -v ON_ERROR_STOP=1 -qAt", { input: sql, encoding: "utf8", timeout: 15000 }).trim();
  } catch { return null; }
}

// ── 1. filter ──────────────────────────────────────────────────
async function filterUp() {
  try {
    const res = await fetch("http://127.0.0.1:3019/api/v1/actions/serve_public_asset?key=email/v1/logo-mail.png", { signal: AbortSignal.timeout(4000) });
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

// ── 2+3+4. supervised tunnel lifecycle ─────────────────────────
const PROBE_KEY = "email/v1/logo-mail.png";
const VERIFY_DEADLINE_MS = 180000; // edge registration + dns propagation can take over a minute
const VERIFY_INTERVAL_MS = 10000;
const MAX_CONSECUTIVE_SICK = 5;

let cf = null;
let consecutiveSick = 0;
let generation = 0;

async function verifyPublic(base) {
  const url = base + PROBE_KEY;
  const deadline = Date.now() + VERIFY_DEADLINE_MS;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(12000), redirect: "follow" });
      if (res.status === 200) {
        const ct = res.headers.get("content-type") ?? "";
        if (ct.includes("image")) return true;
      }
    } catch { /* propagation gap — keep polling */ }
    await new Promise((r) => setTimeout(r, VERIFY_INTERVAL_MS));
  }
  return false;
}

function writeConfig(base) {
  psql("UPDATE avalon.config_entries SET value = '" + base + "' WHERE key = 'public_assets_base_url'");
  psql("UPDATE herald.config_entries SET value = '" + base + "' WHERE key = 'assets_base_url'");
  const check = psql("SELECT value FROM herald.config_entries WHERE key = 'assets_base_url'");
  return check === base;
}

async function healTunnel(url, gen) {
  const base = url + "/api/v1/actions/serve_public_asset?key=";
  // config write waits for postgres — the rows are the truth emails consume
  for (let attempt = 1; attempt <= 60; attempt++) {
    if (gen !== generation) return; // superseded by a newer tunnel
    if (psql("SELECT 1") === "1") {
      if (writeConfig(base)) {
        say("config written: " + base);
        break;
      }
      say("config readback mismatch - retrying");
    }
    await new Promise((r) => setTimeout(r, 10000));
    if (attempt === 60) { say("ERROR: config write exhausted retries"); return; }
  }
  // end-to-end verification — the heal is real only when bytes cross publicly
  const ok = await verifyPublic(base);
  if (gen !== generation) return;
  if (ok) {
    consecutiveSick = 0;
    say("VERIFIED public reachability: " + base + PROBE_KEY + " serves through the internet");
    return;
  }
  consecutiveSick++;
  say("SICK tunnel — never became publicly reachable within " + (VERIFY_DEADLINE_MS / 1000) + "s (" + consecutiveSick + "/" + MAX_CONSECUTIVE_SICK + ") — replacing");
  if (consecutiveSick >= MAX_CONSECUTIVE_SICK) {
    say("FATAL: too many sick tunnels in a row — the network path is broken beyond restart; launcher terminating, HKCU will retry at next logon");
    process.exit(1);
  }
  respawnTunnel();
}

function respawnTunnel() {
  generation++;
  if (cf && !cf.killed) {
    try { cf.kill(); } catch { /* already dead */ }
  }
  say("respawning cloudflared (generation " + generation + ")");
  spawnTunnel();
}

function spawnTunnel() {
  const gen = generation;
  let tunnelUrl = null;
  cf = spawn(cloudflared, ["tunnel", "--url", "http://127.0.0.1:3019", "--no-autoupdate"], { stdio: ["ignore", "pipe", "pipe"] });
  cf.on("exit", (code) => {
    say("cloudflared EXITED code " + code + " (generation " + gen + ")");
    if (gen === generation) {
      // unexpected death — the launcher owns the lifecycle: replace it,
      // do not wait for the next logon
      setTimeout(() => { if (gen === generation) respawnTunnel(); }, 5000);
    }
  });
  const urlRe = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;
  const scan = (chunk) => {
    cfLog.write(chunk);
    if (!tunnelUrl) {
      const m = chunk.toString().match(urlRe);
      if (m) {
        tunnelUrl = m[0];
        say("tunnel url captured: " + tunnelUrl + " (generation " + gen + ")");
        healTunnel(tunnelUrl, gen);
      }
    }
  };
  cf.stdout.on("data", scan);
  cf.stderr.on("data", scan);
  say("cloudflared spawned pid " + cf.pid + " binary " + cloudflared);
}

spawnTunnel();
