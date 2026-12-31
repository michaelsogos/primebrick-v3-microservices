#!/usr/bin/env bash
# citizenship.spec — the executable definition of "the rust boilerplate is a
# citizen of the platform". Measures end-user truth against the LIVE dev
# stack — never logs, never mocks: SQL against the dev registry, HTTP through
# the fabric exactly as the platform reaches the brick.
#
# Repaired to the current dev-stack truth (RS-H4 2026-12-31 — the spec had
# silently rotted under the dev-stack evolution, the exact fail-closed
# measurement class): postgres container is `postgres`; the service code is
# `boilerplate` (user correction RS-W45 — same logical brick across
# languages, multi-instance per language); HTTP probes go through a
# throwaway probe container on the infra network because lane citizens
# NEVER publish host ports (devstack R2 doctrine); instance discrimination
# by instance_id — other boilerplate rows are the ts/python instances.
#
# Run from the host with the dev fleet up:
#   bash scripts/citizenship.spec.sh
# Exit 0 = GREEN (all six), exit 1 = RED with the failed probes enumerated.

set -u
PASS=0
FAIL=0
PSQL="docker exec postgres psql -U primebrick -d primebrick -tA"
INSTANCE="rs-boilerplate-rs"
FABRIC_URL="http://${INSTANCE}:3020"
# probe channel: a throwaway container on the infra network — the same shape
# the governed devstack spec uses; the image is already a fleet dependency.
probe_http() {
  MSYS_NO_PATHCONV=1 docker run --rm --network primebrick-infra-net \
    primebrick-cs-dev-demo:dev bash -c "curl -sf --max-time 8 $1" 2>/dev/null
}

probe() {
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

echo "── rs-boilerplate citizenship spec ──"

# 1. registration ack — service_registry row for THIS instance exists,
#    online (multi-instance: discriminate by instance_id, never by code
#    alone — the ts/python instances share the logical code).
row=$($PSQL -c "SELECT code, status FROM public.service_registry WHERE code = 'boilerplate' AND instance_id = '$INSTANCE'" 2>/dev/null)
if echo "$row" | grep -q "online"; then probe "1.registry-row" 0; else probe "1.registry-row" 1 "no online row for instance $INSTANCE (got: '$row')"; fi

# 2. BE health-checker loop live — the platform actively polls the citizen:
#    last_health_check_at must be fresh (the BE checker cadence is tens of
#    seconds; a timestamp within 150s of now proves the loop, never a log).
now=$($PSQL -c "SELECT extract(epoch from now())::bigint" 2>/dev/null | tr -d '[:space:]')
hb=$($PSQL -c "SELECT extract(epoch from max(last_health_check_at))::bigint FROM public.service_registry WHERE code = 'boilerplate' AND instance_id = '$INSTANCE' AND status = 'online'" 2>/dev/null | tr -d '[:space:]')
if [ -n "$hb" ] && [ -n "$now" ] && [ $((now - hb)) -lt 150 ] 2>/dev/null; then probe "2.be-healthcheck-live" 0; else probe "2.be-healthcheck-live" 1 "now='$now' hb='$hb'"; fi

# 3. health endpoint — 200 with the contractual shape keys, through the
#    fabric exactly as the platform reaches the brick.
health=$(probe_http "$FABRIC_URL/health")
if echo "$health" | grep -q '"service"' && echo "$health" | grep -q '"checks"'; then probe "3.health-200-shape" 0; else probe "3.health-200-shape" 1 "got: ${health:0:120}"; fi

# 4. openapi signature wall — the unsigned request MUST get the contractual
#    401 RFC7807 shape (proof-of-possession is platform-correct behavior).
#    curl -sf fails on 401, so capture the body without the -f flag.
oas=$(MSYS_NO_PATHCONV=1 docker run --rm --network primebrick-infra-net \
  primebrick-cs-dev-demo:dev bash -c "curl -s --max-time 8 $FABRIC_URL/api/v1/openapi.json" 2>/dev/null)
if echo "$oas" | grep -q 'AUTH_SIGNATURE_MISSING' && echo "$oas" | grep -q '"status":401'; then probe "4.openapi-signature-wall" 0; else probe "4.openapi-signature-wall" 1 "got: ${oas:0:120}"; fi

# 5. registration payload — the registry endpoints declaration carries the
#    service surface facts (health endpoint declared), i.e. the platform
#    accepted the citizen with its contractual identity, not a degraded row.
ep=$($PSQL -c "SELECT endpoints::text FROM public.service_registry WHERE code = 'boilerplate' AND instance_id = '$INSTANCE' AND status = 'online'" 2>/dev/null)
if echo "$ep" | grep -q "health"; then probe "5.registration-endpoints" 0; else probe "5.registration-endpoints" 1 "endpoints payload: ${ep:0:120}"; fi

# 6. migrations materialized — the owned schema exists with config_entries
#    seeded (the migration engine proof: signed patches applied at boot).
#    The schema is `boilerplate` — the logical brick identity (RS-W45).
n=$($PSQL -c "SELECT count(*) FROM boilerplate.config_entries" 2>/dev/null | tr -d '[:space:]')
if [ -n "$n" ] && [ "$n" -ge 6 ] 2>/dev/null; then probe "6.migrations-materialized" 0; else probe "6.migrations-materialized" 1 "config_entries count='$n'"; fi

echo "── PASS $PASS FAIL $FAIL ──"
[ "$FAIL" = "0" ]
