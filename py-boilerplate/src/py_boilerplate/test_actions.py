"""test actions — the py_boilerplate's example RPC surface, mirror of the TS
test-actions-route.ts (template parity, user decision 2026-12-18):

    GET  /api/v1/actions/test-ping   — hello-world liveness probe
    POST /api/v1/actions/test-echo   — body-validated echo (write shape)

Non-entity business endpoints live under /api/v1/actions/<action>
(api-path-conventions). Replace both routes with your domain actions on
clone — they exist to prove the cloned service serves RPC for real the
moment it boots.
"""

from datetime import datetime, timezone

from primebrick_sdk.rpc_router import RpcRoute, ValidationError

# permission sentinels — the closed-grammar vocabulary the RBAC plane
# measures: any authenticated user passes, never a public route.
AUTHENTICATED_USER = "_authenticated_user"


async def ping_handler(ctx):
    now = datetime.now(timezone.utc)
    return {
        "pong": True,
        "service": "py_boilerplate",
        "at": now.strftime("%Y-%m-%dT%H:%M:%S.") + f"{now.microsecond // 1000:03d}Z",
    }


def echo_body(raw):
    body = raw if isinstance(raw, dict) else {}
    message = body.get("message")
    if not isinstance(message, str) or len(message) == 0:
        raise ValidationError("Request body must be { message: string }")
    return {"message": message}


async def echo_handler(ctx):
    return {"echo": ctx["body"]["message"]}


def anonymize_body(raw):
    body = raw if isinstance(raw, dict) else {}
    uuid = body.get("uuid")
    if not isinstance(uuid, str) or len(uuid) == 0:
        raise ValidationError("Request body must be { uuid: string }")
    return {"uuid": uuid}


async def anonymize_handler(ctx):
    """The oblio wire door (piece 9 — crypto-shredding): thin wiring over the
    domain operation — every semantic (key destruction, stamping, idempotence,
    RAM coherence) lives in the service/library machinery, never here."""
    from .services.test_items import anonymize_item

    return await anonymize_item(ctx["body"]["uuid"])


# permission sentinels — write surface admin-only, mirror of the entity routes.
AUTHENTICATED_ADMIN = "_authenticated_admin"


TEST_ACTION_ROUTES = [
    RpcRoute(
        "GET",
        "/api/v1/actions/test-ping",
        ping_handler,
        auth="user",
        permissions=[AUTHENTICATED_USER],
        openapi={
            "summary": "Ping the service",
            "description": "Hello-world probe — proves the service route surface is live after a clone. Replace on clone.",
            "tags": ["test"],
            "responseSchema": {
                "type": "object",
                "properties": {
                    "pong": {"type": "boolean"},
                    "service": {"type": "string"},
                    "at": {"type": "string", "format": "date-time"},
                },
            },
        },
    ),
    RpcRoute(
        "POST",
        "/api/v1/actions/test-echo",
        echo_handler,
        auth="user",
        permissions=[AUTHENTICATED_USER],
        openapi={
            "summary": "Echo a message back",
            "description": "Example write RPC — validates the body envelope and echoes it. Replace on clone.",
            "tags": ["test"],
            "requestSchema": {
                "type": "object",
                "required": ["message"],
                "properties": {"message": {"type": "string"}},
            },
        },
        body=echo_body,
    ),
    RpcRoute(
        "POST",
        "/api/v1/actions/anonymize-test-item",
        anonymize_handler,
        auth="user",
        permissions=[AUTHENTICATED_ADMIN],
        openapi={
            "summary": "Erase a test item's personal data (crypto-shredding)",
            "description": "The oblio — destroys the row's per-record key so every secured value becomes "
            "permanently unreadable by physics, stamps anonymized_at, keeps the business shell alive. "
            "Idempotent: repeating on an erased row is a success no-op.",
            "tags": ["test"],
            "requestSchema": {
                "type": "object",
                "required": ["uuid"],
                "properties": {"uuid": {"type": "string", "format": "uuid"}},
            },
        },
        body=anonymize_body,
    ),
]
