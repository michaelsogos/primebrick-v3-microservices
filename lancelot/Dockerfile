# ═══════════════════════════════════════════════════════════════════════
# dev — additive dev shape (docker-dev doctrine, user directive 2026-12-19:
# the whole fleet migrates into containers; user directive 2026-12-20:
# lancelot — the platform gateway born from the be-v3 copy strategy
# (arch-dynamic-port-fabric R.25/R.26) — launches FROM DOCKER, always.
# "LO LANCI DA DOCKER, SEMPRE" — the host-process path does not exist.
#
# The production runtime stage is deliberately ABSENT: lancelot is
# mid-migration (Express expulsion arc in flight, lane
# arch-dynamic-port-fabric) and its deploy artifact story does not exist
# yet. When the migration closes, the production stage lands mirroring
# the fleet reference (herald/chancellor runtime stage over a pnpm
# deploy artifact). Building without --target dev is a loud failure by
# construction — there is no default stage to accidentally ship.
#
# Mirror of the herald/chancellor reference dev stage: SAME base machine,
# NODE_ENV=production (containers are production-shaped even in dev — a
# loopback bind is unreachable through port publishing), dev strictly
# additive. Sources are never copied in — they arrive as the live bind
# mount of the workspace tree at the virtiofs path, so node_modules
# junctions resolve byte-identically to the host (probe-ledgered,
# chancellor-docker-dev Parte B.2).
#
# Build (context = this directory):
#   docker build --target dev -t primebrick-lancelot:dev primebrick-us-v3/lancelot
# ═══════════════════════════════════════════════════════════════════════
FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS dev

ENV NODE_ENV=production
EXPOSE 3001

# git + ssh client: in-container clone/branch/push per the dev-container
# doctrine. Credentials are runtime-injected ONLY — never baked in.
RUN apk add --no-cache git openssh-client ca-certificates

ENV BRICK_DEV=1
# The virtiofs path of the workspace tree INSIDE the container — injected
# by dev-stack at `docker run`, derived mechanically from the clone
# location (never hardcoded: a feature clone lives elsewhere by design).
# Booting without it is a loud failure, never a silent fallback.
ENV WORKSPACE_ROOT_IN_CONTAINER=""

# The polling watcher is mandatory, never bun --hot: fs events do not
# propagate through Windows bind mounts (measured 2026-12-18) — content
# syncs, events don't. dev-watch.mjs polls mtimes and restarts the child,
# forwarding SIGTERM so `docker stop` unregisters cleanly. Watch roots:
# the brick sources + db-meta + the workspace library sources the
# `development` export condition resolves into (mirror of dev-hot.mjs).
CMD ["sh", "-c", "test -n \"$WORKSPACE_ROOT_IN_CONTAINER\" || { echo 'dev: WORKSPACE_ROOT_IN_CONTAINER unset — boot through dev-stack.mjs, never raw docker run' >&2; exit 2; }; exec bun \"$WORKSPACE_ROOT_IN_CONTAINER/primebrick-us-v3/scripts/dev-watch.mjs\" --cwd \"$WORKSPACE_ROOT_IN_CONTAINER/primebrick-us-v3/lancelot\" --watch \"src,db-meta,$WORKSPACE_ROOT_IN_CONTAINER/primebrick-v3-sdk/src,$WORKSPACE_ROOT_IN_CONTAINER/primebrick-dal-v3/src,$WORKSPACE_ROOT_IN_CONTAINER/primebrick-v3-core/src,$WORKSPACE_ROOT_IN_CONTAINER/primebrick-decimal/src\" -- bun --conditions=development src/index.ts"]
