# primebrick-waker — infra-transversal lifecycle adapter (tiering Parte G).
# Single-file bundle produced host-side (`bun build` — the nats client is
# the only dependency and it inlines cleanly); the image carries exactly
# the bundle, nothing else. No package install inside docker at all.
FROM oven/bun:1.4.2-alpine@sha256:d888c0ae6c86d7866ff10c5aafdd9077b36aee6455b33dd270fb93c0dd5cef6f
WORKDIR /app
COPY dist/index.js ./index.js

ENV NODE_ENV=production
# No port, no healthcheck HTTP — the waker is a pure NATS subscriber.
# Liveness is the process itself; the restart policy handles the rest.
CMD ["bun", "index.js"]
