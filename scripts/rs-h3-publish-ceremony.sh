#!/usr/bin/env bash
# rs-h3-publish-ceremony.sh — RS-H3: the governed first publication of the
# primebrick rust train to crates.io (piano rs RS-H3 TIC, 2026-12-30).
#
# Shape: HOST-side orchestration (curl on host is verified against the API;
# the rust dev image carries no curl) + IN-CONTAINER publishes (the pinned
# toolchain is the only one that counts, lane doctrine).
#
# Token hygiene: the value never enters the command line, never the output,
# never the conversation. The user places it in a file outside the repos;
# each publish container receives it as a read-only single-file mount;
# inside, shell substitution populates CARGO_REGISTRY_TOKEN without echo.
# set -x is NEVER enabled in this script.
#
# Order (dependency graph measured in the TIC): decimal, dal-macros (leaves)
# → core (needs decimal) → dal-pg (needs all three) → sdk (needs core+dal-pg).
# Rate limit (crates.io/docs/rate-limits): new-crate burst is 5 — the whole
# train fits the initial burst, no pacing needed.
set -euo pipefail

# Self-locating (chain-container.sh pattern): the script resolves its own
# repo position — replicable on any machine where the lane tree exists,
# never hardcoded to one user's filesystem.
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if WIN_REPO="$(cd "$REPO_ROOT" && pwd -W 2>/dev/null)"; then :; else WIN_REPO="$REPO_ROOT"; fi
WIN_REPO="${WIN_REPO%/.}"
# LANE_HOST = the parent of the lane repos (the dir holding all five rust repos)
LANE_HOST="$(dirname "$WIN_REPO")"
TOKEN_FILE="${1:-${WIN_REPO}/.secrets/crates-io-bootstrap-token}"
IMAGE="primebrick-v3-dal-rs:dev"
TRANSCRIPT="$(cd "$(dirname "$0")/.." && pwd)/out/rs-h3-publish-transcript.txt"
mkdir -p "$(dirname "$TRANSCRIPT")"
: > "$TRANSCRIPT"

log() { echo "$@" | tee -a "$TRANSCRIPT"; }

# ── token file sanity — shape checks only, never content ────────────────────
if [ ! -f "$TOKEN_FILE" ]; then
  log "FATAL: token file not found at $TOKEN_FILE — the user places it there (instructions in chat)"
  exit 2
fi
TSIZE=$(wc -c < "$TOKEN_FILE" | tr -d ' ')
if [ "$TSIZE" -lt 20 ] || [ "$TSIZE" -gt 200 ]; then
  log "FATAL: token file size ${TSIZE} bytes is implausible for a crates.io API token — refusing"
  exit 2
fi
log "token file present (${TSIZE} bytes — plausible shape; content never read by the orchestrator)"

# ── helpers ──────────────────────────────────────────────────────────────────
index_prefix() {
  # sparse index layout: 1-char → 1/n; 2-char → 2/n; 3-char → 3/f/n; else ff/ss/n
  local n="$1" len=${#1}
  if [ "$len" -le 2 ]; then echo "${len}/$n";
  elif [ "$len" -eq 3 ]; then echo "3/${n:0:1}/$n";
  else echo "${n:0:2}/${n:2:2}/$n"; fi
}

poll_index() { # wait until the sparse index carries name@3.0.0
  local name="$1" url="https://index.crates.io/$(index_prefix "$1")" tries=0
  while [ $tries -lt 60 ]; do
    if curl -sf -H "User-Agent: primebrick-lane-rs (contact: dev@primebrick.dev)" "$url" 2>/dev/null | tr ',' '\n' | grep -q '"vers":"3.0.0"'; then
      log "  index carries ${name}@3.0.0 (after ${tries} polls)"
      return 0
    fi
    tries=$((tries+1)); sleep 5
  done
  log "  FATAL: index never showed ${name}@3.0.0 after 5 minutes"
  return 1
}

publish_one() { # dir name dep1,dep2,...
  local dir="$1" name="$2" deps="${3:-}"
  log ""
  log "═══ ${name} ═══"
  if [ -n "$deps" ]; then
    IFS=',' read -ra DA <<< "$deps"
    for dep in "${DA[@]}"; do
      log "  awaiting dependency in index: ${dep}"
      poll_index "$dep"
    done
  fi
  log "  publish (dry-run then live, one container, deps live):"
  if MSYS_NO_PATHCONV=1 docker run --rm \
    -v "${LANE_HOST}:/ws" \
    -v primebrick-rs-cargo-registry:/usr/local/cargo/registry \
    -v primebrick-rs-chain-targets:/cargo-targets \
    -v "${TOKEN_FILE}:/run/secrets/crates-token:ro" \
    -w "/ws/${dir}" \
    -e CARGO_TARGET_DIR=/cargo-targets/h3-publish \
    "$IMAGE" \
    bash -c 'set -eo pipefail
      export CARGO_REGISTRY_TOKEN="$(tr -d "[:space:]" < /run/secrets/crates-token)"
      if [ ${#CARGO_REGISTRY_TOKEN} -lt 20 ]; then echo "token missing or implausible inside container"; exit 2; fi
      echo "── dry-run:"
      cargo publish --dry-run 2>&1 | tail -4
      echo "── live:"
      cargo publish 2>&1 | tail -6' 2>&1 | tee -a "$TRANSCRIPT"; then
    log "  container exited green for ${name}"
  else
    log "  FATAL: publish container failed for ${name} — transcript above; the ceremony stops here"
    exit 1
  fi
}

# ── pre-flight: trees clean and on develop ───────────────────────────────────
for r in primebrick-decimal-rs primebrick-v3-core-rs primebrick-v3-dal-rs primebrick-v3-sdk-rs; do
  dirty=$(git -C "${LANE_HOST}/${r}" status --porcelain | wc -l)
  branch=$(git -C "${LANE_HOST}/${r}" branch --show-current)
  if [ "$dirty" != "0" ] || [ "$branch" != "develop" ]; then
    log "FATAL: ${r} is branch=${branch} dirty=${dirty} — the published tree must be clean develop tip"
    exit 2
  fi
done
log "pre-flight: all four repos clean on develop"

# ── the train — dependency order, sequential always ─────────────────────────
publish_one "primebrick-decimal-rs"                      "primebrick-decimal"     ""
publish_one "primebrick-v3-dal-rs/crates/primebrick-dal-macros" "primebrick-dal-macros" ""
publish_one "primebrick-v3-core-rs"                      "primebrick-core"        "primebrick-decimal"
publish_one "primebrick-v3-dal-rs/crates/primebrick-dal-pg"     "primebrick-dal-pg"     "primebrick-decimal,primebrick-core,primebrick-dal-macros"
publish_one "primebrick-v3-sdk-rs"                       "primebrick-sdk"         "primebrick-core,primebrick-dal-pg"

log ""
log "═══ ceremony complete — the train is public ═══"
