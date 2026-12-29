"""fe build — materializes `fe/dist/` from the hand-authored assets in `fe/`.

The TS bricks run vite: `fe/dist` is build output, never source, and the
integrity/deps siblings (`<chunk>.sha256`, `<chunk>.deps.json`) are emitted
next to the chunk so the host loader can verify bytes before import and
handshake vendor requirements. The python brick authors vanilla ESM by hand —
no bundler exists — but the contract shape is identical, so this IS the build
step, trivial but real:

  * every file in `fe/` (recursive, `dist` itself excluded) is copied verbatim
  * `<asset>.sha256`  — lowercase hex digest of the copied bytes, the exact
    sibling convention the host loader derives with deriveIntegrityUrl
  * `<asset>.deps.json` — `{"vendor_requires": {}}` for js/mjs chunks: a
    hand-authored vanilla chunk imports nothing bare, and the honest manifest
    says so (the host treats a missing manifest as legal too — an explicit
    empty one is simply the truthful declaration)

Runs at every brick boot BEFORE the serving route can answer: a stale
sibling is impossible by construction, never by discipline. `fe/dist` is a
generated artifact — gitignored, never committed, exactly like vite output.
"""

import hashlib
import json
import shutil
from pathlib import Path


def build_fe_assets(brick_root: str) -> list[str]:
    """Rebuild `fe/dist` from `fe/` sources — returns the emitted file names
    (for the boot log). Missing `fe/` is legal: a brick with no custom pages
    simply serves 404 on module-assets, which is the truthful answer."""
    fe_dir = Path(brick_root) / "fe"
    dist_dir = fe_dir / "dist"
    if dist_dir.exists():
        shutil.rmtree(dist_dir)
    if not fe_dir.is_dir():
        return []
    sources = sorted(p for p in fe_dir.rglob("*") if p.is_file() and dist_dir not in p.parents)
    dist_dir.mkdir(parents=True, exist_ok=True)
    emitted: list[str] = []
    for src in sources:
        rel = src.relative_to(fe_dir)
        out = dist_dir / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        data = src.read_bytes()
        out.write_bytes(data)
        emitted.append(str(rel).replace("\\", "/"))
        if src.suffix.lower() in (".js", ".mjs"):
            stem = out.name[: -len(src.suffix)]
            digest = hashlib.sha256(data).hexdigest()
            out.with_name(stem + ".sha256").write_text(digest + "\n", encoding="utf-8")
            out.with_name(stem + ".deps.json").write_text(json.dumps({"vendor_requires": {}}, separators=(",", ":")) + "\n", encoding="utf-8")
    return emitted
