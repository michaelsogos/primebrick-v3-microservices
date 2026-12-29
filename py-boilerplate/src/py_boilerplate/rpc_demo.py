"""rpc demo actions — the RPC surface the custom page invokes (plan §13.76
W3.3, shape TIC D-D): honest endpoints with real answers, never canned
demos:

    GET  /api/v1/actions/server-info       — service identity roundtrip
    GET  /api/v1/actions/test-items-stats  — real DB aggregate over test_items
    POST /api/v1/actions/guarded-error     — a business error surfaced the
                                             governed way: 4xx RFC-7807,
                                             never a crash

Replace with your domain actions on clone — together with fe/boilerplate-pages.js
they teach the module-owned custom page pattern end to end.
"""

import tomllib
from datetime import datetime, timezone
from pathlib import Path

from primebrick_sdk.rpc_router import RpcRoute, ValidationError

from .dal import dal_pool

AUTHENTICATED_USER = "_authenticated_user"


def _brick_version() -> str:
    """The brick's own package version — read from pyproject.toml at the
    brick root, the single source of truth (never a duplicated constant)."""
    try:
        return str(tomllib.loads((Path.cwd() / "pyproject.toml").read_text(encoding="utf-8"))["project"]["version"])
    except Exception:
        return "unknown"


async def server_info_handler(ctx):
    now = datetime.now(timezone.utc)
    return {
        "service": "py_boilerplate",
        "version": _brick_version(),
        "at": now.strftime("%Y-%m-%dT%H:%M:%S.") + f"{now.microsecond // 1000:03d}Z",
    }


async def test_items_stats_handler(ctx):
    """Real aggregate over the real table — the page proves the RPC channel
    reaches the database, not a canned constant."""
    rows = await dal_pool().query("SELECT count(*) AS count FROM py_boilerplate.test_items")
    return {"count": int(rows[0]["count"]) if rows else 0}


async def guarded_error_handler(ctx):
    """A guarded business rule that always fires — the teaching example of
    how a brick surfaces domain refusals: ValidationError carries the stable
    machine code, the router serializes RFC-7807 with status 400. The custom
    page renders it as content; a platform client renders it as a form error."""
    raise ValidationError(
        "This action always refuses — it exists to demonstrate the RFC-7807 "
        "business-error surface: type/title/status/detail with a stable "
        "internal_code the client can branch on.",
        internal_code="DEMO_GUARDED_REFUSAL",
    )


RPC_DEMO_ROUTES = [
    RpcRoute(
        "GET",
        "/api/v1/actions/server-info",
        server_info_handler,
        auth="user",
        permissions=[AUTHENTICATED_USER],
        openapi={
            "summary": "Service identity roundtrip",
            "description": "Answers the service code, its package version and the server timestamp — the liveness-with-content probe the custom page invokes.",
            "tags": ["rpc-demo"],
        },
    ),
    RpcRoute(
        "GET",
        "/api/v1/actions/test-items-stats",
        test_items_stats_handler,
        auth="user",
        permissions=[AUTHENTICATED_USER],
        openapi={
            "summary": "Real aggregate over test_items",
            "description": "count(*) over the example entity table — proves the RPC channel reaches the database.",
            "tags": ["rpc-demo"],
        },
    ),
    RpcRoute(
        "POST",
        "/api/v1/actions/guarded-error",
        guarded_error_handler,
        auth="user",
        permissions=[AUTHENTICATED_USER],
        openapi={
            "summary": "Guarded business error demo",
            "description": "Always refuses with an RFC-7807 business error — the error-surface teaching example.",
            "tags": ["rpc-demo"],
        },
    ),
]
