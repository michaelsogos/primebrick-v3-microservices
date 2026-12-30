# Runtime image over a `pnpm deploy` artifact — build context is the
# deployed dir, NOT this repo. Produce it first:
#   node primebrick-us-v3/scripts/deploy-service.mjs bedivere
#   docker build -f primebrick-us-v3/bedivere/Dockerfile <primebrick>/temp/deploy-out/bedivere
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
COPY templates ./templates
COPY THIRD-PARTY-NOTICES.md licensing-manifest.json licensing-sbom.spdx.json ./
COPY licenses ./licenses

# NODE_ENV is a platform env var — supplied at image level (never in .env,
# never in config_entries). production → release-trusted migration
# signatures only + Secure session cookies.
ENV NODE_ENV=production
# Internal port is always 3008 — comes from config table, not ENV.
# Host port mapping is handled by Terraform.
EXPOSE 3011

HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD bun -e "fetch('http://localhost:3011/health').then(r => process.exit(r.status === 200 ? 0 : 1)).catch(() => process.exit(1))"

CMD ["bun", "dist/index.js"]

# ═══════════════════════════════════════════════════════════════════════
# dev — additive dev shape (W21 multi-stage doctrine: runtime=prod baseline,
# dev=additive layer — same base machine, same env contract). Clones inherit
# this stage verbatim: the only edits the clone needs are the brick name in
# the --cwd path and the port. `docker build --target dev` builds only here.
# ═══════════════════════════════════════════════════════════════════════
FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS dev

ENV NODE_ENV=production
EXPOSE 3011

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
# forwarding SIGTERM so `docker stop` unregisters cleanly.
CMD ["sh", "-c", "test -n \"$WORKSPACE_ROOT_IN_CONTAINER\" || { echo 'dev: WORKSPACE_ROOT_IN_CONTAINER unset — boot through dev-stack.mjs, never raw docker run' >&2; exit 2; }; exec bun \"$WORKSPACE_ROOT_IN_CONTAINER/primebrick-us-v3/scripts/dev-watch.mjs\" --cwd \"$WORKSPACE_ROOT_IN_CONTAINER/primebrick-us-v3/bedivere\" --watch \"src,db-meta,$WORKSPACE_ROOT_IN_CONTAINER/primebrick-v3-sdk/src,$WORKSPACE_ROOT_IN_CONTAINER/primebrick-dal-v3/src,$WORKSPACE_ROOT_IN_CONTAINER/primebrick-v3-core/src,$WORKSPACE_ROOT_IN_CONTAINER/primebrick-decimal/src\" -- bun --conditions=development src/index.ts"]
