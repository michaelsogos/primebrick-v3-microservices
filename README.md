# primebrick-py-boilerplate

Clone-source for Primebrick **python bricks** (microservices). Product of the
polyglot program — governed by `primebrick-workspace/ai-plans/arch-polyglot-python-microservices.md`.

## Clone procedure

1. Copy this repo (never fork the git history): `cp -r primebrick-py-boilerplate primebrick-py-<code>`
2. Rename the token `boilerplate` everywhere — package dir `src/boilerplate`,
   service name, schema, pyproject name (one grep finds them all)
3. Delete the BOILERPLATE GUARD block in `src/boilerplate/__main__.py`
4. Adjust `db-meta/patches` seed config (service_code, http_port), re-sign
   the manifest with your dev key
5. Replace the example `test_item` entity with your domain entities

The guard makes booting an un-renamed clone impossible by construction —
a phantom `boilerplate` module can never register on the fabric.
