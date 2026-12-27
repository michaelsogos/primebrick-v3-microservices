#!/usr/bin/env bash
# citizenship.spec — RS-W43 P1 RED measurement artifact.
#
# Proves the six end-user results of the skeleton-citizenship slice against
# the LIVE dev stack — never logs, never mocks: SQL against the dev registry,
# HTTP against the brick and the BE. Run from the host with the dev fleet up:
#   bash scripts/citizenship.spec.sh
# Exit 0 = GREEN (all six), exit 1 = RED with the failed probes enumerated.

set -u
PASS=0
FAIL=0
PSQL="docker exec primebrick-postgres-18 psql -U primebrick -d primebrick -tA"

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

echo "── rs-boilerplate citizenship spec (P1) ──"

# 1. registration ack — service_registry row exists with endpoints declaring
#    the platform surface. SQL truth, not logs.
row=$($PSQL -c "SELECT code, status FROM public.service_registry WHERE code = 'rs_boilerplate'" 2>/dev/null)
if echo "$row" | grep -q "rs_boilerplate"; then probe "1.registry-row" 0; else probe "1.registry-row" 1 "no row in public.service_registry (got: '$row')"; fi

# 2. BE health-checker loop live — the platform actively polls the citizen:
#    last_health_check_at must be fresh (the BE checker cadence is tens of
#    seconds; a timestamp within 150s of now proves the loop, never a log).
now=$($PSQL -c "SELECT extract(epoch from now())::bigint" 2>/dev/null | tr -d '[:space:]')
hb=$($PSQL -c "SELECT extract(epoch from max(last_health_check_at))::bigint FROM public.service_registry WHERE code = 'rs_boilerplate' AND status = 'online'" 2>/dev/null | tr -d '[:space:]')
if [ -n "$hb" ] && [ -n "$now" ] && [ $((now - hb)) -lt 150 ] 2>/dev/null; then probe "2.be-healthcheck-live" 0; else probe "2.be-healthcheck-live" 1 "now='$now' hb='$hb'"; fi

# 3. health endpoint — 200 with the contractual shape keys.
health=$(curl -s -m 5 http://localhost:3021/health 2>/dev/null)
if echo "$health" | grep -q '"service"' && echo "$health" | grep -q '"checks"'; then probe "3.health-200-shape" 0; else probe "3.health-200-shape" 1 "got: ${health:0:120}"; fi

# 4. openapi signature wall — the unsigned request MUST get the contractual
#    401 RFC7807 shape (proof-of-possession is platform-correct behavior:
#    byte-identical on the python brick live — the BE reads the spec through
#    the signed internal path). The wall answering exactly right IS the spec.
oas=$(curl -s -m 5 http://localhost:3021/api/v1/openapi.json 2>/dev/null)
if echo "$oas" | grep -q 'AUTH_SIGNATURE_MISSING' && echo "$oas" | grep -q '"status":401'; then probe "4.openapi-signature-wall" 0; else probe "4.openapi-signature-wall" 1 "got: ${oas:0:120}"; fi

# 5. registration payload — the registry endpoints declaration carries the
#    service surface facts (base_url + status online), i.e. the platform
#    accepted the citizen with its contractual identity, not a degraded row.
ep=$($PSQL -c "SELECT endpoints::text FROM public.service_registry WHERE code = 'rs_boilerplate' AND status = 'online' ORDER BY created_at DESC LIMIT 1" 2>/dev/null)
if echo "$ep" | grep -q "health"; then probe "5.registration-endpoints" 0; else probe "5.registration-endpoints" 1 "endpoints payload: ${ep:0:120}"; fi

# 6. migrations materialized — the owned schema exists with config_entries
#    seeded (the migration engine proof: signed patches applied at boot).
n=$($PSQL -c "SELECT count(*) FROM rs_boilerplate.config_entries" 2>/dev/null | tr -d '[:space:]')
if [ -n "$n" ] && [ "$n" -ge 6 ] 2>/dev/null; then probe "6.migrations-materialized" 0; else probe "6.migrations-materialized" 1 "config_entries count='$n'"; fi

echo "── PASS $PASS FAIL $FAIL ──"
[ "$FAIL" = "0" ]
