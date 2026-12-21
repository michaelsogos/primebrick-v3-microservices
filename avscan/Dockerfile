# primebrick-avscan — ephemeral L3 scan worker (arch-object-storage S4.5).
# One container, two processes: clamd (the AV engine, RAM-heavy) + the bun
# scan worker (the queue consumer). The container exists STOPPED at rest —
# the waker starts it when scan work arrives, the worker exits on its own
# after the idle timeout. Cost-at-rest of deep scanning: zero.
#
# The app ships as a single bundled file — `bun build` resolves the
# workspace deps (@primebrick/sdk, pg, nats) at build time, so the image
# carries no node_modules at all.

# ── stage 1: bundle the service ──────────────────────────────────────────
# Build context note: the bundle is produced OUTSIDE docker (workspace
# pnpm install + bun build) and copied in — docker cannot resolve
# workspace:* deps without the whole monorepo as context, and the spec/
# provision flow always builds the bundle first anyway.
FROM oven/bun:1.4.2-alpine@sha256:d888c0ae6c86d7866ff10c5aafdd9077b36aee6455b33dd270fb93c0dd5cef6f

# clamd + freshclam from the alpine repos. No tcp — the worker talks to
# the daemon over the unix socket only.
RUN apk add --no-cache clamav clamav-libunrar tzdata \
 && mkdir -p /run/clamav /var/lib/clamav \
 && freshclam --version

WORKDIR /app
COPY dist/index.js ./index.js
COPY docker-entrypoint.sh ./docker-entrypoint.sh
RUN chmod +x ./docker-entrypoint.sh

# clamd.conf/freshclam.conf are written by the entrypoint at every boot —
# runtime env substitution (AVSCAN_STREAM_MAX_LENGTH) beats baked config.
# StreamMaxLength defaults to 10M as a deliberate DEV knob: smaller than
# the 64MiB upload cap so an 11MiB upload is a deterministic, reproducible
# scan-error scenario (user-ratified spec design); production deployments
# must set it above their upload cap.

# No ports, no healthcheck: the worker's liveness is the drain loop itself.
# Signature DB persists on the `primebrick-clamav-db` volume so a fresh
# container does not re-download ~300MB of signatures at every boot.
ENTRYPOINT ["/app/docker-entrypoint.sh"]
