#!/usr/bin/env bash
# specbox.spec — RS-W61 RED measurement artifact.
#
# END-USER RESULT UNDER TEST: the lane operator measures the live rust brick
# with ONE documented docker command — the entity-crud-rs spec executes inside
# the governed specbox container, the host node runtime is never consumed
# (DECISIONS.md 2026-12-21: development executes inside docker).
#
# Self-measurement anatomy (precedent: devin-workspace enforcement-home.spec):
# the spec runs INSIDE the specbox container — a passing run proves the box
# exists, carries the exact pinned tools, reaches the daemon, and mounts the
# tree at the canonical path. R1 (image existence) is asserted host-side by
# the wave executor before the container ever starts — the in-container spec
# cannot measure its own absence.
#
# Run (inside the box):  sh scripts/specbox/specbox.spec.sh
# Exit 0 = GREEN, exit 1 = RED with the failed assertions enumerated.

set -u
PASS=0
FAIL=0

check() {
  local name="$1"; shift
  local outcome="$1"; shift
  if [ "$outcome" = "0" ]; then
    echo "PASS  $name"
    PASS=$((PASS+1))
  else
    echo "FAIL  $name — $*"
    FAIL=$((FAIL+1))
  fi
}

echo "── specbox citizenship spec (RS-W61) ──"

# R2a. bun is the exact fleet pin — a different runtime measures a different
# truth (docker-images.mdx:74 doctrine).
bunver=$(bun --version 2>/dev/null || echo "missing")
if [ "$bunver" = "1.5.0" ]; then
  check "R2a.bun-exact-pin" 0
else
  check "R2a.bun-exact-pin" 1 "bun version '$bunver' — contract is exactly 1.5.0"
fi

# R2b. docker cli present AND reaches the host daemon through the socket —
# the spec probes are all docker exec; a cli that cannot talk is absence.
if docker ps --format '{{.Names}}' >/dev/null 2>&1; then
  check "R2b.docker-cli-daemon" 0
else
  check "R2b.docker-cli-daemon" 1 "docker cli cannot reach the daemon through the socket"
fi

# R3. the entity-crud spec header carries the canonical in-container
# invocation and NEVER instructs host-node execution again.
specfile="scripts/entity-crud-rs.test.mjs"
if [ -f "$specfile" ]; then
  if grep -q "specbox" "$specfile" && ! grep -q "Run: node scripts/entity-crud-rs.test.mjs" "$specfile"; then
    check "R3.header-canonical-invocation" 0
  else
    check "R3.header-canonical-invocation" 1 "header still instructs host node or lacks the specbox invocation"
  fi
else
  check "R3.header-canonical-invocation" 1 "spec file missing at canonical mount path"
fi

# R4. the spec file exists at the canonical mount path — positive evidence
# the tree mount landed where the invocation contract declares.
if [ -f "$specfile" ]; then
  check "R4.spec-at-canonical-path" 0
else
  check "R4.spec-at-canonical-path" 1 "$specfile absent — the mount contract is broken"
fi

echo "── specbox spec: $PASS PASS $FAIL FAIL ──"
[ "$FAIL" = "0" ]
