"""module-assets-route — serves the brick's frontend assets (remote page
chunks) at `GET /api/v1/module-assets/*`.

Mirror of the crm reference `module-assets-route.ts` (transport-only
controller): maps a URL path to a file under `fe/dist`, answers bytes with
the right content-type and cache policy. No domain logic.

    /svc/py_boilerplate/api/v1/module-assets/boilerplate-pages.js     → fe/dist/boilerplate-pages.js
    /svc/py_boilerplate/api/v1/module-assets/boilerplate-pages.sha256 → fe/dist/boilerplate-pages.sha256

Cache policy mirror: content-hashed assets (`-<hash8>.<ext>`) are immutable;
the predictable entry names and the sibling manifests are `no-cache` so a
rebuilt chunk always revalidates.
"""

import re
from pathlib import Path

from primebrick_core.ext_json import dumps as ext_json_dumps
from primebrick_sdk.rpc_router import RpcRoute

ASSETS_ROOT = (Path.cwd() / "fe" / "dist").resolve()

CONTENT_TYPES = {
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
}

# vite embeds an 8+ char base64-ish hash before the extension on split assets.
HASHED_NAME = re.compile(r"-[0-9A-Za-z_-]{8,}\.[0-9A-Za-z]+$")
# sibling manifests always revalidate — a rebuild rewrites them with new content.
SIBLING_MANIFEST = re.compile(r"\.(sha256|deps\.json)$")

# permission sentinel — any authenticated user, mirror of crm's
# Permission.AUTHENTICATED_USER (never public: the bytes ride the session).
AUTHENTICATED_USER = "_authenticated_user"


def resolve_module_asset_path(rel_path: str) -> Path | None:
    """Resolve a request-relative asset path inside the assets root — returns
    the absolute path, or None when the input escapes the root (traversal) or
    is empty. Pure for testability — mirror of the reference resolver:
    normalize FIRST (infix `..` collapsing inside the root is legal), reject
    only when the normalized result escapes."""
    import posixpath

    rel = posixpath.normpath(rel_path) if rel_path else ""
    if not rel or rel == "." or rel.startswith(".."):
        return None
    abs_path = (ASSETS_ROOT / rel).resolve()
    if abs_path != ASSETS_ROOT and ASSETS_ROOT not in abs_path.parents:
        return None
    return abs_path


def module_asset_content_type(abs_path: Path) -> str:
    """Content-type for a served asset — octet-stream fallback for unknown ext."""
    return CONTENT_TYPES.get(abs_path.suffix.lower(), "application/octet-stream")


def module_asset_cache_control(rel_path: str) -> str:
    """Immutable for hashed names; `no-cache` for predictable entries and siblings."""
    if SIBLING_MANIFEST.search(rel_path):
        return "no-cache"
    return "public, max-age=31536000, immutable" if HASHED_NAME.search(rel_path) else "no-cache"


def _send_not_found(res) -> None:
    res.write_head(404, {"Content-Type": "application/json"})
    res.end(ext_json_dumps({
        "type": "about:blank",
        "title": "Not Found",
        "status": 404,
        "detail": "module asset not found",
        "internal_code": "MODULE_ASSET_NOT_FOUND",
    }))


async def module_asset_handler(ctx):
    rel = ctx["params"].get("file") or ""
    abs_path = resolve_module_asset_path(rel)
    if abs_path is None or not abs_path.is_file():
        _send_not_found(ctx["res"])
        return None
    data = abs_path.read_bytes()
    # NO explicit Content-Length — the reference sets it because Node streams;
    # the python transport is buffered and the server frames content-length
    # itself at flush time. A handler-declared duplicate corrupts the wire
    # (strict clients — undici/fetch — reject double content-length as a
    # protocol error; the wire still carries the correct length, computed).
    ctx["res"].write_head(200, {
        "Content-Type": module_asset_content_type(abs_path),
        "Cache-Control": module_asset_cache_control(rel),
    })
    ctx["res"].end(data)
    return None


MODULE_ASSETS_ROUTES = [
    RpcRoute(
        "GET",
        "/api/v1/module-assets/:file*",
        module_asset_handler,
        auth="user",
        permissions=[AUTHENTICATED_USER],
        openapi={
            "summary": "Serve a module FE asset (remote page chunk)",
            "description": "Streams a precompiled frontend asset from the module's fe/dist build output. Used by RemotePageMount to load module-owned pages as ESM chunks.",
            "tags": ["module-assets"],
        },
    )
]
