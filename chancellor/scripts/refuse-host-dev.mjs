/**
 * refuse-host-dev — the enforcement surface of the docker-dev doctrine
 * (chancellor-docker-dev lane, user directive 2026-12-18, verbatim:
 * "totale, senza possibilità di tornare a lavorare come ora").
 *
 * Chancellor develops ONLY inside its dev container. The host-process path
 * is dead by construction — not by convention: this script IS the `dev`
 * entrypoint, so `pnpm dev` can never accidentally boot the service on the
 * host. Why totale: clone-per-feature isolation (every feature branch is a
 * clone running its own container — no shared-tree conflicts) and
 * production-faithful simulation without OS-dependent unknowns. A host
 * process would shadow the container's published port, split the fabric
 * registration and silently fork the development world.
 *
 * The way forward is one command, identical for every lane:
 */
console.error(`
✖  chancellor does not run on the host — docker-dev only.

   Start the dev container through the workspace dev-stack:

       node primebrick-workspace/scripts/dev-stack.mjs start chancellor

   The container bind-mounts THIS tree — edit sources normally, the
   polling watcher inside restarts the service in seconds. Health:
   http://localhost:3006/health — same port, same surface as before.
`);
process.exit(1);
