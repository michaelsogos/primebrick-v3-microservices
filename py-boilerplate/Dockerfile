# syntax=docker/dockerfile:1
# ══════════════════════════════════════════════════════════════════════
# THE mandatory brick Dockerfile — one file, two shapes:
#
#   runtime  THE production baseline. python:3.13-slim is the platform
#            interpreter — the 3.13 pin is a physical fact of this image,
#            not a human discipline.
#   dev      runtime + additive dev tooling (git, watch-restart entry).
#            Activated at DOCKER level only — `docker build --target dev`
#            or the compose target — never through project files.
#
# Clone-source for every python brick: on clone, the `boilerplate` token
# rename covers the module name below; adjust the port. Nothing else.
# ══════════════════════════════════════════════════════════════════════

FROM python:3.13-slim AS runtime

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

# NODE_ENV is a platform env var — supplied at image level (never in .env,
# mirroring the TS boilerplate Dockerfile doctrine). The production baseline
# binds 0.0.0.0 (resolve_http_bind_host contract: NODE_ENV=production →
# all-interfaces, loopback otherwise). Containers are production-shaped even
# in dev — a loopback bind is unreachable through port publishing by
# construction, so the baseline carries production and dev stays additive.
ENV NODE_ENV=production

WORKDIR /app

# Third-party dependency union — exact pins mirroring the product library
# pyprojects (dal-py / sdk-py). Python's vendoring shape: binary wheels
# install at image build, never at runtime. The BuildKit pip cache mount
# keeps rebuilds fast without polluting any project file.
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install \
      "psycopg[binary]==3.3.9" \
      "nats-py==2.17.0" \
      "cryptography==51.0.1" \
      "tzdata==2026.6" \
      "openpyxl==3.1.5" \
      "et-xmlfile==2.0.0" \
      "redis==8.2.1"

# Product libraries + brick sources. PROD seam: a deploy step vendors the
# library source trees into the build context (libs/ carries only a
# .gitkeep in the clone-source — see libs/README). In DEV these paths are
# bind-mounted live, so the image content here is simply overridden and
# never authoritative.
COPY libs ./libs
COPY src ./src
COPY db-meta ./db-meta
COPY fe ./fe
COPY dev_watch.py ./

# The brick + the product libraries as source trees. The __main__.py
# bootstrap's host-workspace resolution no-ops here (those paths do not
# exist in the image) — this env is the single source of truth.
ENV PYTHONPATH=/app/src:/app/libs/sdk/src:/app/libs/dal/src:/app/libs/core/src

# Internal port — comes from <schema>.config_entries (seed), never ENV.
# Host mapping is the orchestrator's concern.
EXPOSE 3020

HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://localhost:3020/health', timeout=5).status == 200 else 1)" || exit 1

# Syntax enforcement at construction: a source tree that does not compile
# must never become an image — the build dies here, never the boot.
RUN python -m compileall -q src libs

CMD ["python", "-m", "boilerplate"]

# ══════════════════════════════════════════════════════════════════════
# dev — additive-only layer. Everything above is byte-identical to prod;
# everything below exists in dev images alone.
# ══════════════════════════════════════════════════════════════════════
FROM runtime AS dev

# git + ssh client: in-container clone/branch/push per the dev-container
# doctrine. Credentials are runtime-injected ONLY (ssh-agent forwarding or
# runtime secrets) — never baked into any layer.
RUN apt-get update \
    && apt-get install -y --no-install-recommends git openssh-client ca-certificates \
    && rm -rf /var/lib/apt/lists/*

ENV BRICK_DEV=1

# watch-and-restart entry — the python mirror of `bun --hot`: edit a
# mounted source file, the service restarts within ~1s. The guard-exit
# case is graceful: dev_watch waits for changes instead of crash-looping.
CMD ["python", "dev_watch.py", "-m", "boilerplate", "--watch", "src"]
