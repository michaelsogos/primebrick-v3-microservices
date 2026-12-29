# Runtime image over a `pnpm deploy` artifact — build context is the
# deployed dir, NOT this repo. Produce it first:
#   node primebrick-us-v3/scripts/deploy-service.mjs chancellor
#   docker build -f primebrick-us-v3/chancellor/Dockerfile <primebrick>/temp/deploy-out/chancellor
# The deployed package.json has workspace deps pinned to real versions and
# node_modules vendored — no install/build inside the image.
FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS runtime

WORKDIR /app

COPY package.json ./
COPY node_modules ./node_modules
COPY dist ./dist
COPY fe ./fe
COPY db-meta ./db-meta
COPY scripts ./scripts
COPY docs ./docs
COPY THIRD-PARTY-NOTICES.md licensing-manifest.json licensing-sbom.spdx.json ./
COPY licenses ./licenses

ENV NODE_ENV=production
# Internal port is always 3006 — comes from config table, not ENV.
# Host port mapping is handled by Terraform.
EXPOSE 3006

HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD bun -e "fetch('http://localhost:3006/health').then(r => process.exit(r.status === 200 ? 0 : 1)).catch(() => process.exit(1))"

CMD ["bun", "dist/index.js"]

# ═══════════════════════════════════════════════════════════════════════
# dev — additive dev shape (chancellor-docker-dev doctrine, mirroring the
# python lane's W21 multi-stage ratification). The ONLY way chancellor runs
# in development — the host-process path is dead by user ratification
# (F2-b 2026-12-18).
#
# Why a sibling stage rather than `FROM runtime`: the runtime stage above
# is artifact-PACKAGING (COPYs of the deploy-out tree) whose build context
# is the deployed dir — inheriting it would drag those COPYs into the dev
# build, whose context is this repo. The doctrine's substance is preserved
# instead: SAME base machine, SAME env contract (NODE_ENV=production —
# containers are production-shaped even in dev, a loopback bind is
# unreachable through port publishing by construction), dev strictly
# additive. `docker build --target dev` builds only this branch.
#
# Build (context = this directory — no sources are copied in, they arrive
# as the live bind mount at runtime):
#   docker build --target dev -t primebrick-chancellor:dev primebrick-us-v3/chancellor
# ═══════════════════════════════════════════════════════════════════════
FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS dev

ENV NODE_ENV=production
EXPOSE 3006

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
CMD ["sh", "-c", "test -n \"$WORKSPACE_ROOT_IN_CONTAINER\" || { echo 'dev: WORKSPACE_ROOT_IN_CONTAINER unset — boot through dev-stack.mjs, never raw docker run' >&2; exit 2; }; exec bun \"$WORKSPACE_ROOT_IN_CONTAINER/primebrick-us-v3/scripts/dev-watch.mjs\" --cwd \"$WORKSPACE_ROOT_IN_CONTAINER/primebrick-us-v3/chancellor\" --watch \"src,db-meta,$WORKSPACE_ROOT_IN_CONTAINER/primebrick-v3-sdk/src,$WORKSPACE_ROOT_IN_CONTAINER/primebrick-dal-v3/src,$WORKSPACE_ROOT_IN_CONTAINER/primebrick-v3-core/src,$WORKSPACE_ROOT_IN_CONTAINER/primebrick-decimal/src\" -- bun --conditions=development src/index.ts"]
