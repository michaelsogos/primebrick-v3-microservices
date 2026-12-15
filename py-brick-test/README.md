# primebrick-py-brick-test

Python brick cloned from the boilerplate template — a **system brick** living
inside the `primebrick-us-v3` monorepo (`py-brick-test/`), governed by
`primebrick-workspace/ai-plans/arch-polyglot-python-microservices.md`.

Identity: service code `py_brick_test` — snake_case everywhere (package,
schema, service code); only this repo directory keeps dashes. The platform
registry enforces `^[a-z][a-z0-9_]*$` at enrollment — the dash form does
not exist in production. Canonical port: **3010**.

## Dev boot

The brick runs containerized, governed by the dev stack:

```
node primebrick-workspace/scripts/dev-stack.mjs start py-brick-test
```

Container shape: image `primebrick-py-boilerplate:dev` on
`primebrick-infra-net`; this repo mounts over `/app` rw; product libraries
mount read-only at `/libs/{sdk,dal,core}/src`. Env coordinates are
container-shaped — PG host is `postgres` (network DNS), never localhost.
Watch scope `src:db-meta` — source AND migration edits hot-reload the
brick, mirroring what `bun --hot` gives TypeScript services for free.

## Verify the brick is alive — the platform truth, not logs

```
curl http://localhost:3010/health
curl http://localhost:3010/api/v1/openapi.json
docker exec primebrick-postgres-18 psql -U primebrick -d primebrick -c \
  "SELECT code, status, part_of, last_health_check_at FROM public.service_registry WHERE code='py_brick_test';"
```

`status=online` with an advancing `last_health_check_at` means the BE
consumed registration and heartbeats — the only proof that matters. Logs
are the mechanism; the registry is the truth.

## Database patches — the rules that bite

- **Never edit a patch once it has been applied anywhere.** The migration
  engine verifies applied patches by content hash and refuses to boot on
  drift — enforcement, not inconvenience. A wrong seed is corrected by a
  NEW patch that UPDATEs the data, never by editing the old file.
- Every patch content change requires re-signing `db-meta/MANIFEST.json`
  **inside the container** — host python may be unable to import psycopg,
  the container always can. Boot fails closed on unsigned or stale
  manifests.
- The `.signing-key` is dev-only and runtime-injected — never commit real
  key material.

## Layout

- `src/py_brick_test/` — the service: `__main__.py` boot, entity/services,
  routes composition
- `db-meta/` — signed migrations + manifest
- `dev_watch.py` — dev hot-reload watcher (byte-identical across bricks;
  forwards SIGTERM so `docker stop` yields graceful shutdown)
- `Dockerfile` — mandatory, two shapes: `runtime` is the production
  baseline (python:3.13-slim pin), `dev` adds tooling
