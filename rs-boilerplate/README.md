# primebrick-rs-boilerplate

Clone-source for Primebrick **rust bricks** (microservices). Product of the
polyglot program — governed by `primebrick-workspace/ai-plans/arch-polyglot-rust-microservices.md`.

**This template is a live citizen, not a dead skeleton**: it runs permanently
on the dev stack as the rust instance of service `boilerplate` (port 3020,
multi-instance per language — the same logical brick the python and
typescript instances embody) — what you copy IS what runs, so the
clone-source can never drift from platform reality.

Dependencies resolve from the **published crates.io train** with exact pins
(`primebrick-sdk`, `primebrick-dal-pg`, `primebrick-core` — API reference on
[docs.rs](https://docs.rs/primebrick-sdk)). No sibling checkouts, no lane
layout: the clone builds anywhere cargo and docker exist.

## Clone procedure

1. Copy this template out of the monorepo (never fork the git history) — it
   lives at `primebrick-us-v3/rs-boilerplate` for system bricks; external
   teams receive the directory as a self-contained export:
   `cp -r primebrick-us-v3/rs-boilerplate primebrick-rs-<code>`
2. Choose the service code — **snake_case, no dashes, no exceptions**. The
   platform registry rejects anything outside `^[a-z][a-z0-9_]*$` at
   enrollment; the dash form does not exist in production. One token is used
   everywhere: crate name, schema, service_code. Only the repo directory
   keeps dashes (`primebrick-rs-<code>`), because repo names are not service
   codes.
3. Rename TWO token families everywhere — one grep finds them all:
   - `boilerplate` — the service code and schema: the seeds, `src/main.rs`
     (`service_name`, `OWNED_SCHEMAS`), nav declarations. Your brick gets
     YOUR snake_case code, never a language-prefixed one: the service code
     is the logical identity, language-neutral by design
   - `rs-boilerplate`/`rs_boilerplate` — the artifact names: crate name in
     `Cargo.toml`, docker image references, the dev-watch/citizenship
     scripts. Convention: the clone keeps the `rs-` prefix on artifact
     names only (`primebrick-rs-<code>` repo, `rs-<code>` crate)
4. Adjust `db-meta/patches` seed config (service_code, http_port), then
   re-sign the manifest — the signer is part of the clone, a composition of
   the published dal-pg primitives:

   ```
   cargo run --bin db-meta-resign
   ```

   The dev-only private key lives at `db-meta/.signing-key` (never
   committed — generate a throwaway pair for a fresh clone; the public half
   goes in `db-meta/keys.json`).
5. Replace `README.md` with `README.brick.md` and substitute its
   `{{SERVICE_CODE}}`/`{{REPO_NAME}}`/`{{PORT}}` placeholders — they are
   deliberately NOT the rs_boilerplate token, so mechanical substitution
   cannot double-mangle names
6. Replace the example `test_item` entity in `src/entities.rs` with your
   domain entities
7. Wire the dev-stack entry — copy the `rs-boilerplate` entry in
   `primebrick-workspace/scripts/dev-stack-uat.mjs` and adjust name/dir/port

Rename enforcement is collision, not ceremony: the boilerplate itself runs
on the dev stack holding service code `boilerplate` and its fabric port —
an un-renamed clone cannot boot as a distinct citizen (the registry code is
already taken by the live instances, the enrollment shape already
declared). Rename first, then boot.

## Database patches — the rules that bite

- **Never edit a patch once it has been applied anywhere.** The migration
  engine verifies applied patches by content hash and refuses to boot on
  drift — this is enforcement, not inconvenience. A wrong seed is corrected
  by a NEW patch that UPDATEs the data, never by editing the old file.
- Every patch content change requires re-signing `db-meta/MANIFEST.json`
  (step 4 command). Boot fails closed on unsigned or stale manifests.
- The `.signing-key` is dev-only and runtime-injected — never commit real
  key material.
- Patch hashes are computed over EOL-normalized text: CRLF and LF spellings
  of the same patch are the same artifact — Windows authors are safe by
  construction.

## Dev boot — the compiled-language loop

The brick runs containerized on the dev stack. Rust is compiled: the dev
loop is `scripts/dev-watch.sh` — initial build, run, poll source mtimes on
a slow cadence (filesystem events do NOT propagate through Windows bind
mounts), rebuild + restart on change. The target dir is volume-cached so
rebuilds are incremental — the honest cost of a compiled language, measured
never hidden. Container stop delivers SIGTERM to the watcher, which forwards
it to the brick so the graceful-shutdown chain (unregister, revocation,
pool close) actually runs.

Environment coordinates are **container-shaped**: `DATABASE_URL` host is
`postgres` (dev-stack network DNS), never localhost; NATS likewise.

## Verify the brick is alive — the platform truth, not logs

```
curl http://localhost:<port>/health
curl http://localhost:<port>/api/v1/openapi.json
docker exec primebrick-postgres-18 psql -U primebrick -d primebrick -c \
  "SELECT code, status, part_of, last_health_check_at FROM public.service_registry WHERE code='<code>';"
```

`status=online` with an advancing `last_health_check_at` means the BE
consumed registration and heartbeats — the only proof that matters. Logs
are the mechanism; the registry is the truth.

## Citizenship spec — the executable definition of "citizen"

`scripts/citizenship.spec.sh` measures the brick LIVE on the dev stack:
registry row, fresh health-check heartbeat, OpenAPI surface, a full CRUD
roundtrip over HTTP against the example entity. Run it against the dev
container:

```
bash scripts/citizenship.spec.sh
```

A clone whose citizenship spec passes is a citizen by measurement, not by
hope. Adjust the `INSTANCE` constant inside the spec when cloning — it
is the container name of your brick in the lane (`<brick>-<slug>`), and
the fabric URL derives from it.

## Docker — the mandatory file

`Dockerfile` is part of the clone-source and is **not optional**: one file,
three stages — `builder` compiles the release binary against the public
registry with the pinned toolchain, `runtime` carries only the binary plus
`db-meta` on slim debian, `dev` carries the toolchain for the watched dev
loop. Production builds are self-contained: the context is the brick
directory alone, dependencies resolve from crates.io inside the build.

## Lane-internal pre-release integration

Testing unpublished library changes at brick level: uncomment the
`[patch.crates-io]` section at the bottom of `Cargo.toml` — cargo rebinds
the registry entries to sibling checkouts. Never commit with the patch
active: the template ships registry-shaped or it is not a template.
