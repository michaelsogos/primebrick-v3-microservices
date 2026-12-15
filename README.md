# primebrick-py-py_brick_test

Clone-source for Primebrick **python bricks** (microservices). Product of the
polyglot program — governed by `primebrick-workspace/ai-plans/arch-polyglot-python-microservices.md`.

## Clone procedure

1. Copy this repo (never fork the git history): `cp -r primebrick-py-py_brick_test primebrick-py-<code>`
2. Rename the token `py_brick_test` everywhere — package dir `src/py_brick_test`,
   service name, schema, pyproject name (one grep finds them all)
3. Delete the BOILERPLATE GUARD block in `src/py_brick_test/__main__.py`
4. Adjust `db-meta/patches` seed config (service_code, http_port), re-sign
   the manifest with your dev key
5. Replace the example `test_item` entity with your domain entities

The guard makes booting an un-renamed clone impossible by construction —
a phantom `py_brick_test` module can never register on the fabric.

## Docker — the mandatory file

`Dockerfile` is part of the clone-source and is **not optional**: one file,
two shapes — `runtime` is THE production baseline (python:3.13-slim; the
interpreter pin is a fact of the image, not a discipline), `dev` is the
same image plus additive dev tooling (git, watch-restart entry), activated
at docker level only:

```
docker build --target dev -t <brick>:dev .
docker run --rm -it --network primebrick-infra-net \
  -v <workspace>/primebrick-v3-sdk-py/src:/libs/sdk/src \
  -v <workspace>/primebrick-v3-dal-py/src:/libs/dal/src \
  -v <workspace>/primebrick-v3-core-py/src:/libs/core/src \
  -v <brick-repo>/src:/app/src \
  -p 3020:3020 <brick>:dev
```

Inside the container there is no Windows, no Smart App Control, no host
python — the brick talks to PG/NATS by network DNS (`postgres`,
`primebrick-nats`). Git credentials are runtime-injected only (ssh-agent
forwarding or runtime secrets), never baked into any layer.
