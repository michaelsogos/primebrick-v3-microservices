#!/usr/bin/env node
/**
 * dev-refuse-host — enforcement of the docker-dev doctrine (user directive
 * 2026-12-18: the container is the ONLY way of working — host-process dev
 * does not exist). Wired as the `dev`/`predev` script of every migrated
 * brick: running `pnpm dev` on the host refuses loudly and teaches the way.
 */
const service = process.argv[2] ?? 'this brick';
console.error(`
[FATAL] ${service} — host-process development does not exist anymore.

This brick lives in a docker container — the same machine as production,
the same lifecycle as production, sources hot-reloaded from your feature
branch through the bind mount. There is no host shortcut by design.

The way of working:
  node primebrick-workspace/scripts/dev-stack.mjs start ${service.replace(/^primebrick-/, '')}

The container is built from the brick's own Dockerfile dev stage; dev-stack
owns build/run/wake. Edit sources on the host exactly as before — the
polling watcher inside the container restarts the service in seconds.
`);
process.exit(1);
