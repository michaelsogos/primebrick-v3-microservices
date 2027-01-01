# syntax=docker/dockerfile:1
# ══════════════════════════════════════════════════════════════════════
# THE mandatory brick Dockerfile — one file, two shapes:
#
#   runtime  THE production baseline. FROM primebrick/python-brick-runtime —
#            the platform base image carries the 3.13 interpreter and the
#            pip-installed product libraries: the pin is a physical fact of
#            the image, never a human discipline.
#   dev      runtime + additive dev tooling (git, watch-restart entry).
#            Activated at DOCKER level only — `docker build --target dev`
#            or the compose target — never through project files.
#
# Clone-source for every python brick: on clone, the `boilerplate` token
# rename covers the module name below; adjust the port. Nothing else.
# ══════════════════════════════════════════════════════════════════════

# cucitura pip (W-PILOT.1, 2026-12-29): il brick nasce dalla base image del
# deployment model ratificato — python runtime + le tre lib prodotto
# pip-installate da PyPI, esattamente come le installa un autore esterno.
# ZERO sorgenti vendored: la promessa open-source e' la cucitura stessa.
# Il pin avanza col treno release delle lib (stessa mozione della base image).
FROM primebrick/python-brick-runtime:3.0.4 AS runtime

# NODE_ENV=production e' ereditato dalla base image (image-level, mai .env).
# La baseline production binda 0.0.0.0 per costruzione.

WORKDIR /app

# Brick sources only — le lib arrivano da site-packages (pip), mai da
# sorgenti vendored. In DEV le sorgenti di lane sono bind-mounted live e la
# risoluzione sibling del bootstrap le ante mette in sys.path — il loop di
# sviluppo resta sul codice vivo, la produzione sui package pubblicati.
COPY src ./src
COPY db-meta ./db-meta
COPY fe ./fe
COPY dev_watch.py ./

# Solo il brick sulla path — le lib risolvono da site-packages. Il bootstrap
# __main__.py no-oppa in produzione (quattro parents soli) per costruzione.
ENV PYTHONPATH=/app/src

# Internal port — comes from <schema>.config_entries (seed), never ENV.
# Host mapping is the orchestrator's concern.
EXPOSE 3020

HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://localhost:3020/health', timeout=5).status == 200 else 1)" || exit 1

# Syntax enforcement at construction: a source tree that does not compile
# must never become an image — the build dies here, never the boot.
RUN python -m compileall -q src

CMD ["python", "-m", "py_boilerplate"]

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
CMD ["python", "dev_watch.py", "-m", "py_boilerplate", "--watch", "src"]
