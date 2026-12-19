/**
 * dev-watch — zero-dependency polling watch-and-restart runner for bun
 * microservices IN DEV CONTAINERS (docker-dev doctrine — converged
 * cross-lane interface: chancellor + kms, 2026-12-18).
 *
 * Why this exists — measured fact, never an assumption: `bun --hot` relies
 * on filesystem events, and fs events do NOT propagate through Windows
 * bind mounts into Docker Desktop containers (content syncs, events don't —
 * probed empirically 2026-12-18, chancellor-docker-dev Parte B.1). Inside
 * a dev container the only honest watcher is a polling one. Bun mirror of
 * the python lane's dev_watch.py (arch-polyglot-python-microservices W21):
 *
 *   - mtime scan of the watched trees every 500ms — every file type counts
 *     (a .sql patch is boot-relevant exactly like a .ts source)
 *   - 300ms quiet-period batching — one restart per edit burst, never a storm
 *   - the watcher is PID 1 in the container: SIGTERM (docker stop) is
 *     forwarded to the child so the service unregisters cleanly — no orphan
 *     registry rows, no decaying cursors
 *   - child crash never crash-loops: the watcher waits for the next change
 *
 * Usage:
 *   bun dev-watch.mjs [--cwd <dir>] [--watch dir1,dir2,...] -- <child cmd...>
 *
 *   --cwd     service root — the watcher chdirs there FIRST; relative watch
 *             roots and the child command resolve against it (the dev-stack
 *             entry passes the brick dir inside the virtiofs mount).
 *   --watch   comma-separated scan roots — relative ones against cwd,
 *             absolute ones as-is (the workspace library sources live outside
 *             the brick root by construction). Default: src
 *   --        everything after is the child command VERBATIM — the watcher
 *             injects nothing (mirror of dev_watch.py `--` semantics).
 */
import { spawn } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve, join, isAbsolute } from 'node:path';
import process from 'node:process';

const POLL_INTERVAL_MS = 500;
const QUIET_PERIOD_MS = 300;
const NOISE_DIRS = new Set(['node_modules', '.git', 'dist', '.svelte-kit', '__pycache__']);

// Parallel scan — measured necessity, never taste: every stat through the
// virtiofs mount costs ~45ms, so a serial scan of the watched trees (407
// files: brick + shared libs) took 16-22 SECONDS — the "500ms poll" never
// existed and detection latency alone ate the reload budget (2026-12-18
// forensic). Pipelining the stats at concurrency 32 measures the same scan
// at ~2.9s. mtime rounded to SECONDS: sub-second precision is meaningless
// for a polling watcher, and through the virtiofs metadata cache it
// re-resolves at different precision across expiry boundaries — phantom
// dirty scans measured as ~2min-periodic restart storms with zero real
// writes (same forensic).
async function scanMtimes(roots) {
  const files = [];
  const walk = (dir) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (!NOISE_DIRS.has(e.name)) walk(p);
      } else {
        files.push(p);
      }
    }
  };
  for (const root of roots) {
    const abs = isAbsolute(root) ? root : resolve(process.cwd(), root);
    if (existsSync(abs)) walk(abs);
  }
  const out = new Map();
  let idx = 0;
  const worker = async () => {
    while (idx < files.length) {
      const i = idx++;
      try {
        const st = await stat(files[i]);
        out.set(files[i], Math.round(st.mtimeMs / 1000));
      } catch { /* vanished mid-scan — next poll catches it */ }
    }
  };
  await Promise.all(Array.from({ length: 32 }, worker));
  return out;
}

function fingerprint(map) {
  let acc = '';
  for (const k of [...map.keys()].sort()) acc += `${k}=${map.get(k)};`;
  return acc;
}

function killChild(child, forceAfterMs = 5000) {
  if (!child || child.devWatchDead) return;
  try { child.kill('SIGTERM'); } catch { return; }
  const timer = setTimeout(() => {
    try { if (!child.devWatchDead) child.kill('SIGKILL'); } catch { /* already gone */ }
  }, forceAfterMs);
  timer.unref();
}

function parseArgs(argv) {
  let cwd = null;
  let watch = ['src'];
  let childCmd = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--cwd') { cwd = argv[++i]; }
    else if (argv[i] === '--watch') { watch = (argv[++i] ?? '').split(',').filter(Boolean); }
    else if (argv[i] === '--') { childCmd = argv.slice(i + 1); break; }
    else {
      console.error(`dev-watch: unknown argument '${argv[i]}' — usage: bun dev-watch.mjs [--cwd dir] [--watch a,b] -- <child cmd...>`);
      process.exit(2);
    }
  }
  return { cwd, watch: watch.length ? watch : ['src'], childCmd };
}

async function main() {
  const { cwd, watch, childCmd } = parseArgs(process.argv.slice(2));
  if (!childCmd.length) {
    console.error('dev-watch: no child command after `--` — usage: bun dev-watch.mjs [--cwd dir] [--watch a,b] -- <child cmd...>');
    process.exit(2);
  }
  if (cwd) {
    try { process.chdir(cwd); } catch (e) {
      console.error(`dev-watch: cannot chdir to '${cwd}' — ${e.message}`);
      process.exit(2);
    }
  }

  let child = null;
  let stopRequested = false;
  let exitLogged = false;

  const startChild = () => {
    const c = spawn(childCmd[0], childCmd.slice(1), { stdio: 'inherit', env: process.env });
    // Death is tracked HERE, never via `exitCode`: POSIX semantics (both Node
    // and Bun) — a signal-killed process has NO exit code, so `exitCode`
    // stays null forever after a SIGTERM kill. Measured empirically in the
    // dev container 2026-12-18: `waitGone` keyed on exitCode deadlocked the
    // restart chain permanently. The 'exit' event is the only honest death
    // certificate (code null + signal set for signal kills).
    c.devWatchDead = false;
    c.devWatchExit = null;
    c.on('exit', (code, signal) => {
      c.devWatchDead = true;
      c.devWatchExit = { code, signal };
    });
    child = c;
    exitLogged = false;
    child.on('error', (e) => {
      console.error(`dev-watch: child spawn failed — ${e.message} (cmd: ${childCmd.join(' ')})`);
    });
  };

  console.error(`dev-watch: starting ${childCmd.join(' ')} — cwd ${process.cwd()} — watching [${watch.join(', ')}] (poll ${POLL_INTERVAL_MS}ms)`);
  startChild();

  let fp = fingerprint(await scanMtimes(watch));
  let prevMap = null;
  let dirtyAt = null;

  // ── SIGTERM/SIGINT — the graceful-shutdown chain, correct by construction ─
  // Forensic 2026-12-19 (D10 hunt): the previous shape set a flag here and
  // forwarded from the LOOP — two compounding defects. (1) Latency: the loop
  // spends its life inside `await scanMtimes()` (~3s through virtiofs), so the
  // forward waited a full scan cycle. (2) Fatal: the loop's forwarding branch
  // `return`ed WITHOUT re-scheduling the next iteration, the exit timer was
  // unref'd, and every other timer in this process is unref'd — the event
  // loop emptied within milliseconds, PID 1 exited, the container died and
  // the kernel SIGKILLed the child MID-UNREGISTER. Measured: docker stop
  // never produced a registry unregister. The replica experiment (throwaway
  // container) proved the correct shape: forward HERE, immediately, and stay
  // alive on a REF'D hard cap until the child's own exit event — the only
  // honest witness that the unregister completed. 4s cap sits comfortably
  // inside docker stop's 10s grace; the child's measured cleanup is ~1s.
  let shutdownArmed = false;
  const gracefulShutdown = (sig) => {
    if (shutdownArmed) return;
    shutdownArmed = true;
    stopRequested = true;
    console.error(`dev-watch: ${sig} — forwarding to child, waiting for graceful exit`);
    if (!child || child.devWatchDead) { process.exit(0); return; }
    const victim = child;
    victim.on('exit', () => {
      console.error('dev-watch: child exited cleanly — watcher leaving');
      process.exit(0);
    });
    killChild(victim);
    // REF'D on purpose — this timer is what keeps the event loop (and thus
    // the container) alive while the child unregisters. Never unref it.
    setTimeout(() => {
      console.error('dev-watch: graceful window expired — leaving (docker SIGKILL follows)');
      process.exit(0);
    }, 4000);
  };
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));

  const loop = async () => {
    if (stopRequested) return; // shutdown in flight — the handler owns the endgame
    if (child && child.devWatchDead && !exitLogged) {
      const ex = child.devWatchExit;
      const how = ex?.signal ? `signal ${ex.signal}` : `code ${ex?.code ?? '?'}`;
      console.error(`dev-watch: child exited (${how}) — waiting for changes to restart`);
      exitLogged = true;
    }
    const curMap = await scanMtimes(watch);
    const cur = fingerprint(curMap);
    if (cur !== fp) {
      fp = cur;
      dirtyAt = Date.now();
      // forensic surface: name the paths that changed — a restart storm with
      // zero real writes was untraceable until the watcher itself became the
      // evidence (2026-12-18: phantom-burst hunt).
      if (prevMap) {
        const diffs = [];
        for (const [k, v] of curMap) { if (prevMap.get(k) !== v) diffs.push(k); }
        for (const k of prevMap.keys()) { if (!curMap.has(k)) diffs.push(`-${k}`); }
        if (diffs.length) console.error(`dev-watch: dirty paths: ${diffs.slice(0, 4).join(' | ')}${diffs.length > 4 ? ` (+${diffs.length - 4})` : ''}`);
      }
    }
    prevMap = curMap;
    if (dirtyAt !== null && Date.now() - dirtyAt >= QUIET_PERIOD_MS) {
      dirtyAt = null;
      console.error('dev-watch: change detected — restarting');
      killChild(child);
      // restart only after the child is really gone — overlapping boots
      // double-register and double-consume
      const victim = child;
      const waitGone = setInterval(() => {
        if (!victim || victim.devWatchDead) {
          clearInterval(waitGone);
          if (child === victim) startChild();
        }
      }, 100);
      waitGone.unref();
    }
    setTimeout(loop, POLL_INTERVAL_MS);
  };
  setTimeout(loop, POLL_INTERVAL_MS);
}

main();
