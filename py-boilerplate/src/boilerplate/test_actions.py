"""test actions — the boilerplate's example RPC surface, mirror of the TS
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
        "service": "boilerplate",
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
]
