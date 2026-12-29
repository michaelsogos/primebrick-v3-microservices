# primebrick-py-boilerplate

Clone-source for Primebrick **python bricks** (microservices). Product of the
polyglot program — governed by `primebrick-workspace/ai-plans/arch-polyglot-python-microservices.md`.

**This template is a live citizen, not a dead skeleton**: it runs permanently
on the dev stack as service `py_boilerplate` (port 3020) — what you copy IS what
runs, so the clone-source can never drift from platform reality.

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
3. Rename the token `py_boilerplate` everywhere — package dir `src/py_boilerplate`,
   service name, schema, pyproject name (one grep finds them all)
4. Adjust `db-meta/patches` seed config (service_code, http_port), re-sign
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

5. Replace `README.md` with `README.brick.md` and substitute its
   `{{SERVICE_CODE}}`/`{{REPO_NAME}}`/`{{PORT}}`/`{{DEV_STACK_NAME}}`
   placeholders — they are deliberately NOT the py_boilerplate token, so
   mechanical substitution cannot double-mangle names
6. Replace the example `test_item` entity with your domain entities
7. Wire the dev-stack entry — copy the `py_boilerplate` entry in
   `primebrick-workspace/scripts/dev-stack.mjs` and adjust name/dir/port/publish
   (shape detailed in the dev-boot section below)

Rename enforcement is collision, not ceremony: the py_boilerplate itself runs
on the dev stack holding port 3020 and service code `py_boilerplate` — an
un-renamed clone cannot boot on the same stack (the port is already held,
the registry code already taken). Rename first, then boot.

## Database patches — the rules that bite

- **Never edit a patch once it has been applied anywhere.** The migration
  engine verifies applied patches by content hash and refuses to boot on
  drift — this is enforcement, not inconvenience. A wrong seed is corrected
  by a NEW patch that UPDATEs the data, never by editing the old file.
- Every patch content change requires re-signing `db-meta/MANIFEST.json`
  (step 4 command). Boot fails closed on unsigned or stale manifests.
- The `.signing-key` is dev-only and runtime-injected — never commit real
  key material.

## Dev boot — dev-stack wiring

The brick runs containerized on the dev stack. Entry shape for
`primebrick-workspace/scripts/dev-stack.mjs` (copy the `py_boilerplate`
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

## Specs — the executable definition of "citizen"

The clone inherits two executable specs — they ARE the definition of done,
not documentation:

- **Construction spec** — travels with the clone in `tests/` (rename the
  token there too): registry shape, service composition, entity meta,
  OpenAPI generation. Run inside the dev container (host python may lack
  psycopg; the container never does):

  ```
  MSYS_NO_PATHCONV=1 docker run --rm \
    --network primebrick-infra-net \
    -e DATABASE_URL=postgres://primebrick:primebrick_dev@postgres:5432/primebrick \
    -v <brick-repo>:/app:rw \
    -v <workspace>/primebrick-v3-sdk-py/src:/libs/sdk/src:ro \
    -v <workspace>/primebrick-v3-dal-py/src:/libs/dal/src:ro \
    -v <workspace>/primebrick-v3-core-py/src:/libs/core/src:ro \
    primebrick-py-boilerplate:dev python -m unittest discover /app/tests
  ```

  The infra network and `DATABASE_URL` are not optional: the end-user
  specs boot the brick in-process — they reach postgres, nats and redis
  through the dev-stack network, exactly like the deployed container
  does. When the dev container itself is already running, the equivalent
  shortcut is `MSYS_NO_PATHCONV=1 docker exec primebrick-py-boilerplate \
  python -m unittest discover -s /app/tests`.

- **Citizenship spec** — parametric, lives in the workspace; measures the
  brick LIVE on the dev stack: health, OpenAPI paths, exact registry row,
  heartbeat cadence, a full CRUD roundtrip over HTTP, graceful shutdown
  with unregister:

  ```
  node primebrick-workspace/scripts/brick-citizenship.test.mjs --code <code> --port <port>
  ```

A clone that passes both is a citizen by measurement, not by hope.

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
