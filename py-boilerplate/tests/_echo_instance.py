"""Echo instance — a second brick booted as its own process for the
cross-instance coherence spec (W-EV.2). This is NOT a test: it is the
instance-A fixture the spec spawns. It boots the SAME production machinery
the in-process spec instance runs — dal, mesh, emission wiring, consumption
wiring, HTTP wire — on the port given as argv[1], then serves forever.

Run inside the container: python tests/_echo_instance.py <port>
"""

import asyncio
import sys
from pathlib import Path

_ROOTS = []
_here = Path(__file__).resolve()
for depth in (3, 2):
    try:
        _ROOTS.append((_here.parents[depth] / "primebrick-v3-sdk-py").parent)
    except IndexError:
        pass
_ROOTS.append(Path("/libs"))
for root in _ROOTS:
    for lib, probe in (
        ("primebrick-v3-sdk-py", "primebrick_sdk/create_microservice.py"),
        ("primebrick-v3-dal-py", "primebrick_dal/executor.py"),
        ("primebrick-v3-core-py", "primebrick_core/ext_json.py"),
    ):
        src = root / lib / "src"
        if (src / probe).exists() and str(src) not in sys.path:
            sys.path.insert(0, str(src))

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

NATS_URL = "nats://primebrick-nats:4222"


async def main(port: int) -> None:
    import py_boilerplate.dal as brick_dal
    from py_boilerplate.service_routes import build_route_handler
    from primebrick_sdk.auth_config import init_auth_config, load_auth_config
    from primebrick_sdk.http_server import create_http_server

    class _AuthConfigStub:
        async def load(self):
            return {}

    init_auth_config(_AuthConfigStub())
    brick_dal.init_dal()
    await load_auth_config()
    from primebrick_sdk.redis_client import create_redis_client

    try:
        await asyncio.to_thread(create_redis_client, "redis://redis:6379")
    except Exception:
        pass
    brick_dal.mesh_custody()
    await brick_dal.sync_boilerplate_mesh()

    # the events-plane wiring — emission AND (W-EV.2) cross-instance
    # consumption, exactly the production boot composition.
    import nats as nats_mod

    nc = await nats_mod.connect(NATS_URL)
    from primebrick_sdk.nats_events import wire_entity_events

    await wire_entity_events(nc, brick_dal.dal_pool(), service_code="py_boilerplate")

    await create_http_server(
        port=port,
        service_name="echoinstance",
        route_handler=build_route_handler(),
        internal_provenance="off",
    )
    print(f"echo-instance-ready:{port}", flush=True)
    await asyncio.Event().wait()


if __name__ == "__main__":
    asyncio.run(main(int(sys.argv[1])))
