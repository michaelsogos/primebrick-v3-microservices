#!/usr/bin/env bash
# dev-watch — the compiled-language dev loop (mirror of dev_watch.py doctrine):
# initial build, run, poll source mtimes on a slow cadence (fs events do NOT
# propagate through Windows bind mounts — the virtiofs lesson is lane doctrine),
# rebuild + restart on change. The target dir is volume-cached so rebuilds are
# incremental — the honest cost of a compiled language, measured never hidden.
#
# Signal contract (mirror of dev_watch.py): the container stop path delivers
# SIGTERM to PID 1 — this script — never to the brick directly. The trap
# forwards it to the child so the graceful-shutdown chain (unregister,
# vault/config revocation, pool close) actually runs; `wait` on a background
# sleep keeps the poll loop interruptible — a foreground `sleep` would defer
# the trap past the docker grace period and SIGKILL would eat the cleanup.
set -u
set -o pipefail

# The brick dir is script-relative, never a hardcoded root: the governed lane
# shape (dev-stack lane) bind-mounts the lane root at the virtiofs-mirrored
# host path and /ws simply does not exist there — the legacy machine-dev
# geometry is dead (dev-stack v1.1 doctrine). Layout independence is the
# point: the same script serves every mount geometry.
cd "$(dirname "$0")/.."

# The watch signature covers the brick AND the sibling rust libraries: they
# are cargo path-deps, so a change in sdk-rs/dal-rs/core-rs IS a change in
# this brick's build inputs — the parity the typescript watcher always had
# (its --watch roots list the sibling libs). Missing siblings contribute
# nothing (find errors are eaten): the constellation check is dev-stack's
# job, the watcher degrades rather than dies.
sig() {
  {
    find src db-meta/patches Cargo.toml -type f -printf '%T@ %p\n' 2>/dev/null
    # sibling path-deps, layout measured 2026-12-28: core-rs and sdk-rs are
    # single crates (src/ at root); dal-rs is a cargo workspace whose crates
    # live under crates/ (primebrick-dal-pg + primebrick-dal-macros — the
    # proc-macro crate is a build input as real as any source file).
    find ../../primebrick-v3-core-rs/src ../../primebrick-v3-core-rs/Cargo.toml -type f -printf '%T@ %p\n' 2>/dev/null
    find ../../primebrick-v3-sdk-rs/src ../../primebrick-v3-sdk-rs/Cargo.toml -type f -printf '%T@ %p\n' 2>/dev/null
    find ../../primebrick-v3-dal-rs/crates ../../primebrick-v3-dal-rs/Cargo.toml -type f -printf '%T@ %p\n' 2>/dev/null
  } | sort | sha256sum | cut -d' ' -f1
}

build() {
  echo "[dev-watch] cargo build…" >&2
  cargo build 2>&1 | tail -5
}

pid=0
stop_requested=0
on_term() {
  echo "[dev-watch] SIGTERM — forwarding to child for graceful shutdown" >&2
  stop_requested=1
  [ "$pid" != 0 ] && kill -TERM "$pid" 2>/dev/null
}
trap on_term TERM INT

last="$(sig)"
echo "[dev-watch] starting rs-boilerplate" >&2
while [ "$stop_requested" = 0 ]; do
  if build; then
    ./target/debug/rs-boilerplate &
    pid=$!
    while kill -0 "$pid" 2>/dev/null; do
      sleep 3 &
      wait $! 2>/dev/null
      [ "$stop_requested" != 0 ] && break
      now="$(sig)"
      if [ "$now" != "$last" ]; then
        echo "[dev-watch] change detected — rebuilding" >&2
        last="$now"
        kill "$pid" 2>/dev/null
        wait "$pid" 2>/dev/null
        break
      fi
    done
    [ "$stop_requested" != 0 ] && { wait "$pid" 2>/dev/null; exit $?; }
    # if the process died on its own, wait before relaunch to avoid hot loops
    kill -0 "$pid" 2>/dev/null || sleep 2
  else
    echo "[dev-watch] build failed — waiting for changes" >&2
    while [ "$(sig)" = "$last" ] && [ "$stop_requested" = 0 ]; do
      sleep 3 &
      wait $! 2>/dev/null
    done
    [ "$stop_requested" != 0 ] && exit 0  # build-fail loop: no child exit to propagate — 0 is the honest truth there
    last="$(sig)"
  fi
done
exit 0
