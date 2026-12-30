# specbox — the governed execution home of the us-v3 end-user specs
# (DECISIONS.md 2026-12-21: development executes inside docker, the host is
# never consumed). The spec files probe the live fleet exclusively through
# `docker exec` against sibling containers — so the box needs exactly three
# things: the pinned bun runtime, the docker cli, and the host daemon socket.
# Construction mirrors harness/conformance-box.Dockerfile (fabric-spec-rs)
# pin-for-pin — every repo owns its machinery image, the pins are shared by
# doctrine (docs/dev-guide/docker-images.mdx:30-33), never by cross-repo
# dependency.
#
# Build:  MSYS_NO_PATHCONV=1 docker build -t primebrick-us-specbox:dev -f scripts/specbox/Dockerfile scripts/specbox
# Run:    MSYS_NO_PATHCONV=1 docker run --rm \
#           -v /var/run/docker.sock:/var/run/docker.sock \
#           -v /mnt/host/d/git/primebrick:/mnt/host/d/git/primebrick \
#           -w /mnt/host/d/git/primebrick/_lanes/rs/primebrick-us-v3 \
#           primebrick-us-specbox:dev \
#           bun scripts/entity-crud-rs.test.mjs
#
# The tree mount MUST land at the same path the Docker Desktop VM uses for
# the host drives (/mnt/host/...) — the measured contract of the lane
# conformance-box, same daemon, same reason: daemon-side paths are the VM
# view, never the client view. The working directory selects WHICH checkout
# the spec file comes from (lane clone or root) — the measurement target is
# the live fleet either way.

FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645

# docker CLI — the client binary only, copied from the pinned official
# image. The daemon is never in here: the socket mount reaches the host's.
COPY --from=docker:28-cli@sha256:625d9431a9f54c5a2bc90f24f0e1c3d55b1349fd857dd85035f98c2c9acbdd4d /usr/local/bin/docker /usr/local/bin/docker

# bash + git — the specbox spec is bash (self-measurement anatomy) and the
# governed lane tooling executes in here too; safe.directory `*` is
# structural: the bind-mounted repos are owned by the host user, never by
# the container's — ownership mismatch is the mount contract, not a defect.
RUN apk add --no-cache bash git && git config --global --add safe.directory '*'
