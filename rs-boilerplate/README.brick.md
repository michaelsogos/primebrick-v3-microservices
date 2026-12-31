# {{REPO_NAME}}

Rust brick cloned from `primebrick-rs-boilerplate` — governed by
`primebrick-workspace/ai-plans/arch-polyglot-rust-microservices.md`.

Identity: service code `{{SERVICE_CODE}}` — snake_case everywhere (crate,
schema, service code); only this repo directory keeps dashes. The platform
registry enforces `^[a-z][a-z0-9_]*$` at enrollment — the dash form does
not exist in production. Canonical port: **{{PORT}}**.

## Dev boot

The brick runs containerized, governed by the dev stack. The dev loop is
`scripts/dev-watch.sh`: build inside the pinned-toolchain container, run,
poll source mtimes, rebuild on change — incremental through the
volume-cached target dir.

## Verify

```
curl http://localhost:{{PORT}}/health
bash scripts/citizenship.spec.sh
```

`status=online` in `public.service_registry` with an advancing
`last_health_check_at` is the only proof that matters — the platform truth,
never logs.

## Database patches

Never edit an applied patch — the migration engine refuses to boot on hash
drift. After any patch content change:

```
cargo run --bin db-meta-resign
```

Boot fails closed on unsigned or stale manifests.
