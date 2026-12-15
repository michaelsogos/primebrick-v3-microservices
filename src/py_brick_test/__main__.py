"""py_brick_test microservice — boot entry (clone-source; rename on clone).

Mirror of the TS py_brick_test src/index.ts: same guard doctrine, same
create_microservice wiring, same boot log surface. Run with:
    python -m py_brick_test            (after clone+rename+guard removal)
"""

import asyncio
import sys
from pathlib import Path

# sibling-checkout source resolution — the python bricks consume the
# product libraries (core/dal/sdk) from their workspace checkouts, exactly
# like the conformance harness does. On clone nothing changes here.
_LIBS = Path(__file__).resolve().parents[3]
for src, probe in (
    (_LIBS / "primebrick-v3-sdk-py" / "src", "primebrick_sdk/create_microservice.py"),
    (_LIBS / "primebrick-v3-dal-py" / "src", "primebrick_dal/executor.py"),
    (_LIBS / "primebrick-v3-core-py" / "src", "primebrick_core/ext_json.py"),
):
    if (src / probe).exists():
        sys.path.insert(0, str(src))

from primebrick_sdk.create_microservice import create_microservice  # noqa: E402
from primebrick_sdk.logger import logger  # noqa: E402

from .adapters import (  # noqa: E402
    PyBrickTestAuthConfigPort,
    ConfigRepositoryAdapter,
    HealthCheckAdapter,
)
from .dal import OWNED_SCHEMAS, dal_close, dal_pool, db_banner, init_dal  # noqa: E402
from .db_migrations import MigrationEngineAdapter  # noqa: E402
from .service_routes import build_route_handler  # noqa: E402


async def main() -> None:

    await create_microservice(
        service_name="py_brick_test",
        service_display_name="Py Brick Test",
        service_description="Pilot python brick — full-citizenship proof of the polyglot fabric (WP3 pilot P1)",
        icon="package",
        icon_type="icon",
        schemas=OWNED_SCHEMAS,
        part_of="system",
        env_schema={"DATABASE_URL": {"required": True, "description": "PostgreSQL connection — the only env-sourced setting"}},
        init_dal=init_dal,
        dal_close=dal_close,
        dal_pool=dal_pool,
        config_repository_adapter=lambda: ConfigRepositoryAdapter(),
        auth_config_port=lambda: PyBrickTestAuthConfigPort(),
        health_check_port=lambda: HealthCheckAdapter(),
        route_handler=build_route_handler(),
        internal_provenance="off",
        endpoints={},
        db_patches={
            "engine": MigrationEngineAdapter(dal_pool, OWNED_SCHEMAS[0], str(Path.cwd() / "db-meta" / "patches")),
            "pool": dal_pool,
            "patches_dir": str(Path.cwd() / "db-meta" / "patches"),
        },
        db_banner=db_banner,
        on_ready=None,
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
