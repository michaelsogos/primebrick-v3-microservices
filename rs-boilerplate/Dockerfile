# syntax=docker/dockerfile:1
# rs-boilerplate — ONE multi-stage Dockerfile (lane dev-container doctrine).
#
# DEV stage: the pinned rust toolchain (same baseline as the library repos)
# plus git — the brick sources are bind-mounted at runtime, cargo builds
# inside the container with the target dir volume-cached (virtiofs small-file
# IO over a Windows bind mount would otherwise dominate the dev loop).
# Dependencies resolve from the registry through the shared cargo cache
# volumes — no lane layout assumption exists anymore.
#
# PROD stage: multi-stage release build — builder compiles with the exact
# same pinned toolchain, runtime carries ONLY the static-ish binary on slim
# debian (rust links everything but glibc statically; ca-certificates for
# outbound TLS). Post-publication shape (RS-H4 2026-12-31): the dependencies
# resolve from the crates.io registry inside the build, so the context is
# the boilerplate directory ALONE — an external author builds exactly this
# file with zero sibling checkouts, per the fusion doctrine.

# -- builder -- release compile against the public registry -------------------
FROM rust:1.100.1-slim-trixie AS builder
# throttled link jobs — the measured docker-desktop OOM wedge (2026-12-29
# cross-lane note): parallel codegen peaks memory with job count, not source
# size. Same counter pattern as harness/testee-throttled.Dockerfile.
ARG CARGO_BUILD_JOBS=4
ENV CARGO_BUILD_JOBS=${CARGO_BUILD_JOBS}
WORKDIR /app
# dep-layer caching: manifest+lock first so a source-only edit never
# re-fetches the dependency tree.
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release --locked \
 && mkdir -p /out \
 && cp target/release/rs-boilerplate /out/rs-boilerplate

# -- runtime -- production baseline ------------------------------------------
FROM debian:trixie-slim AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=builder /out/rs-boilerplate /app/rs-boilerplate
# db-meta travels IN the image — the migration engine reads cwd/db-meta at
# boot (signed patches, never hand-run). Missing db-meta = a brick that
# applies nothing and serves empty tables; the copy is load-bearing.
COPY db-meta /app/db-meta
# NODE_ENV=production is load-bearing, never cosmetic: the sdk bind-host
# policy (byte port of the TS reference resolveHttpBindHost) binds 0.0.0.0
# ONLY under production — without it the brick listens on the container
# loopback and the edge can never reach it. TS/python images carry this
# in-image; the rust runtime stage missed it (RS-H1 measurement catch —
# first real boot of the prod shape, 2026-12-30).
ENV NODE_ENV=production
ENV DATABASE_URL=""
# the brick reads its port from config_entries — the process binds whatever
# the seed declares; EXPOSE is documentation-only and must match the seed
# (boilerplate.config_entries http_port=3020 — measured live 2026-12-28;
# the 3021 of the machine-dev era was a host-network uniqueness artifact).
EXPOSE 3020
ENTRYPOINT ["/app/rs-boilerplate"]

# -- dev -- additive layer: toolchain + watcher, sources mounted at runtime --
FROM rust:1.100.1-slim-trixie AS dev
# bash is toolchain here, never a convenience: dev-watch.sh declares
# `#!/usr/bin/env bash` and uses pipefail — debian-slim carries only dash.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates bash \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /ws/primebrick-us-v3/rs-boilerplate
# no ENTRYPOINT here — the invoker (dev-stack entry, operator) carries the
# command; an entrypoint would concatenate with cmd into a broken argv.
