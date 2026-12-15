# primebrick-py-boilerplate

Clone-source for Primebrick **python bricks** (microservices). Product of the
polyglot program — governed by `primebrick-workspace/ai-plans/arch-polyglot-python-microservices.md`.

## Clone procedure

1. Copy this template out of the monorepo (never fork the git history) — it lives
   at `primebrick-us-v3/py-boilerplate` for system bricks; external teams receive
   the directory as a self-contained export: `cp -r primebrick-us-v3/py-boilerplate primebrick-py-<code>`
2. Choose the service code — **snake_case, no dashes, no exceptions**. The
   platform registry rejects anything outside `^[a-z][a-z0-9_]*$` at
   enrollment; the dash form does not exist in production. One token is used
   everywhere: package dir, schema, service_code. Only the repo directory
   keeps dashes (`primebrick-py-<code>`), because repo names are not service
   codes.
3. Rename the token `boilerplate` everywhere — package dir `src/boilerplate`,
   service name, schema, pyproject name (one grep finds them all)
4. Delete the BOILERPLATE GUARD block in `src/boilerplate/__main__.py`
5. Adjust `db-meta/patches` seed config (service_code, http_port), re-sign
   the manifest — **inside the container** (host python may be unable to
   import psycopg; the container always can):

   ```
   MSYS_NO_PATHCONV=1 docker run --rm \
     -v <workspace>/primebrick-v3-dal-py/src:/libs/dal/src:ro \
     -v <workspace>/primebrick-v3-core-py/src:/libs/core/src:ro \
     -v <brick-repo>:/brick:rw \
     -v <brick-repo>/db-meta/.signing-key:/run/key:ro \
     -e PYTHONPATH=/libs/dal/src:/libs/core/src \
     primebrick-py-boilerplate:dev python /brick/db-meta/resign.py
   ```

6. Replace `README.md` with `README.brick.md` and substitute its
   `{{SERVICE_CODE}}`/`{{REPO_NAME}}`/`{{PORT}}`/`{{DEV_STACK_NAME}}`
   placeholders — they are deliberately NOT the boilerplate token, so
   mechanical substitution cannot double-mangle names
7. Replace the example `test_item` entity with your domain entities

The guard makes booting an un-renamed clone impossible by construction —
a phantom `boilerplate` module can never register on the fabric.

## Database patches — the rules that bite

- **Never edit a patch once it has been applied anywhere.** The migration
  engine verifies applied patches by content hash and refuses to boot on
  drift — this is enforcement, not inconvenience. A wrong seed is corrected
  by a NEW patch that UPDATEs the data, never by editing the old file.
- Every patch content change requires re-signing `db-meta/MANIFEST.json`
  (step 5 command). Boot fails closed on unsigned or stale manifests.
- The `.signing-key` is dev-only and runtime-injected — never commit real
  key material.

## Dev boot — dev-stack wiring

The brick runs containerized on the dev stack. Entry shape for
`primebrick-workspace/scripts/dev-stack.mjs` (copy the pilot `py-brick-test`
entry and adjust name/dir/port/publish):

- image `primebrick-py-boilerplate:dev`, network `primebrick-infra-net`
- the whole brick repo mounts over `/app` rw; product libraries mount
  read-only at the image's own `/libs/{sdk,dal,core}/src` seam
- env coordinates are **container-shaped**: `DATABASE_URL` host is
  `postgres` (network DNS), never localhost; NATS likewise
- watch scope `src:db-meta` — migration edits hot-reload the brick,
  mirroring what `bun --hot` gives TypeScript services for free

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

## Docker — the mandatory file

`Dockerfile` is part of the clone-source and is **not optional**: one file,
two shapes — `runtime` is THE production baseline (python:3.13-slim; the
interpreter pin is a fact of the image, not a discipline), `dev` is the
same image plus additive dev tooling (git, watch-restart entry), activated
at docker level only. Adjust `EXPOSE` and the healthcheck port to the
brick's canonical port — the template ships the pilot default.

Inside the container there is no Windows, no Smart App Control, no host
python — the brick talks to PG/NATS by network DNS (`postgres`,
`primebrick-nats`). Git credentials are runtime-injected only, never baked
into any layer.
