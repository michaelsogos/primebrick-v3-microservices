"""py_boilerplate microservice — boot entry (clone-source AND permanent
dev-stack citizen, option B 2026-12-18: what you clone IS what runs).

Mirror of the TS py_boilerplate src/index.ts create_microservice wiring.
Run with:
    python -m py_boilerplate
"""

import asyncio
import sys
from pathlib import Path

# sibling-checkout source resolution — the python bricks consume the
# product libraries (core/dal/sdk) from their workspace checkouts, exactly
# like the conformance harness does. On clone nothing changes here.
# Sibling-constellation resolution: this file lives at
# <constellation>/primebrick-us-v3/py-boilerplate/src/py_boilerplate/__main__.py — parents[4]
# is the constellation root in every layout (host machine, lane worktree, /ws mirror
# container), so the product libraries resolve with zero mounts and zero PYTHONPATH
# injection. (parents[3] — the original value — computed the us-v3 repo root, where the
# probes NEVER exist: the mechanism was dead since birth and only PYTHONPATH saved the boot.)
# Depth guard: in the production image this file sits at
# /app/src/py_boilerplate/__main__.py — only four parents exist, so parents[4]
# would raise IndexError and kill the boot. There the vendored libraries are
# carried by PYTHONPATH (the Dockerfile seam) and the sibling resolution must
# no-op exactly as documented — never crash.
_here = Path(__file__).resolve()
if len(_here.parents) > 4:
    _LIBS = _here.parents[4]
    for src, probe in (
        (_LIBS / "primebrick-v3-sdk-py" / "src", "primebrick_sdk/create_microservice.py"),
        (_LIBS / "primebrick-v3-dal-py" / "src", "primebrick_dal/executor.py"),
        (_LIBS / "primebrick-v3-core-py" / "src", "primebrick_core/ext_json.py"),
    ):
        if (src / probe).exists():
            sys.path.insert(0, str(src))

from primebrick_sdk.create_microservice import create_microservice  # noqa: E402
from primebrick_dal.sequence_runtime import make_sequence_revive_job  # noqa: E402

from .adapters import (  # noqa: E402
    BoilerplateAuthConfigPort,
    ConfigRepositoryAdapter,
    HealthCheckAdapter,
)
from .dal import OWNED_SCHEMAS, dal_close, dal_pool, db_banner, init_dal, sync_boilerplate_mesh  # noqa: E402
from .db_migrations import MigrationEngineAdapter  # noqa: E402
from .fe_build import build_fe_assets  # noqa: E402
from .nav_declaration import BOILERPLATE_NAV  # noqa: E402
from .service_routes import build_route_handler  # noqa: E402


async def main() -> None:
    # The py_boilerplate IS a permanent dev-stack citizen by design (option B,
    # user decision 2026-12-18, plan §13.67): it boots as the self-named
    # `py_boilerplate` service, so what you clone IS what runs — zero template
    # drift possible. The historical guard died with the thin rewrite; the
    # clone procedure loses the rename-guard step entirely.
    # fe build first — materialize fe/dist (assets + sha256/deps siblings)
    # before the serving route can answer: stale integrity is impossible by
    # construction, never by discipline.
    emitted = build_fe_assets(str(Path.cwd()))
    if emitted:
        print(f"[fe-build] dist materialized: {', '.join(emitted)}", flush=True)

    await create_microservice(
        service_name="py_boilerplate",
        service_display_name="Boilerplate Service",
        service_description="Clone-source template for new python microservices — rename <py_boilerplate> with your service code",
        icon="package",
        icon_type="icon",
        schemas=OWNED_SCHEMAS,
        part_of="system",
        env_schema={"DATABASE_URL": {"required": True, "description": "PostgreSQL connection — the only env-sourced setting"}},
        init_dal=init_dal,
        dal_close=dal_close,
        dal_pool=dal_pool,
        config_repository_adapter=lambda: ConfigRepositoryAdapter(),
        auth_config_port=lambda: BoilerplateAuthConfigPort(),
        health_check_port=lambda: HealthCheckAdapter(),
        route_handler=build_route_handler(),
        internal_provenance="enforce",
        endpoints={},
        # Module nav self-declaration — persisted in service_registry.endpoints.nav
        # via service.register; the sdk derives the entity leaves/routes from the
        # SAME declarations that serve the CRUD and merges these cosmetics on top
        # (mirror of the TS py_boilerplate wiring — the brick becomes visible in the
        # launcher by construction, never hand-registered anywhere else).
        nav=BOILERPLATE_NAV,
        db_patches={
            "engine": MigrationEngineAdapter(dal_pool, OWNED_SCHEMAS[0], str(Path.cwd() / "db-meta" / "patches")),
            "pool": dal_pool,
            "patches_dir": str(Path.cwd() / "db-meta" / "patches"),
        },
        db_banner=db_banner,
        on_ready=sync_boilerplate_mesh,
        # FLE mesh wiring (W-FLE.3): the factory subscribes the rotation hints
        # and re-invokes this port on each — metadata-only, never material on
        # the bus. The custody port itself threads into entity services at
        # composition time (services/test_items.py), constructed I/O-free.
        mesh_sync_port=sync_boilerplate_mesh,
        # sequence-revive wiring (W-SEQNOW.2) — mirror of the TS py_boilerplate
        # `sequenceRevive: dalMigrations.makeSequenceReviveJob()`: every
        # dal-backed service fires the generational sweep in-process. The
        # conn resolver is lazy — the option is built before init_dal runs.
        sequence_revive=make_sequence_revive_job(OWNED_SCHEMAS[0], lambda: dal_pool().raw),
    )

    # stay alive — the service serves until the dev-stack (or the operator)
    # terminates it; graceful shutdown is wired inside create_microservice.
    while True:
        await asyncio.sleep(3600)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
