# primebrick-waker — infra-transversal lifecycle adapter (tiering Parte G).
# Single-file bundle produced host-side (`bun build` — the nats client is
# the only dependency and it inlines cleanly); the image carries exactly
# the bundle, nothing else. No package install inside docker at all.
FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645
WORKDIR /app
COPY dist/index.js ./index.js

ENV NODE_ENV=production
# No port, no healthcheck HTTP — the waker is a pure NATS subscriber.
# Liveness is the process itself; the restart policy handles the rest.
CMD ["bun", "index.js"]
