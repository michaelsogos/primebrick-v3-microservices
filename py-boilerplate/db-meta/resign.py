"""Re-sign db-meta/MANIFEST.json — the tool the README clone flow documents.

Run INSIDE the dev container (host python may lack psycopg/cryptography):

    docker run --rm \
      -v <brick-repo>:/brick:rw \
      -v <dal-py>/src:/libs/dal/src:ro \
      -v <brick-repo>/db-meta/.signing-key:/run/key:ro \
      -e PYTHONPATH=/libs/dal/src:/libs/core/src \
      primebrick-py-boilerplate:dev python /brick/db-meta/resign.py

The hash chain is IMPORTED from the migration engine itself — the manifest
can never drift from what the boot-time fail-closed verifier expects:
sha256 over the EOL-normalized patch text (CRLF and LF spellings of the
same patch are the same artifact — Windows authors are safe by construction).
"""

from __future__ import annotations

import json
import os
import sys
from datetime import datetime, timezone

from primebrick_dal.migrations.engine import normalize_patch_eol, sha256_hex
from primebrick_dal.migrations.manifest import sign_manifest

DB_META = os.path.dirname(os.path.abspath(__file__))
PATCHES_DIR = os.path.join(DB_META, "patches")
MANIFEST_PATH = os.path.join(DB_META, "MANIFEST.json")

KEY_CANDIDATES = [
    "/run/key",  # README clone-flow mount point
    os.path.join(DB_META, ".signing-key"),  # dev-local fallback
]


def load_private_key() -> str:
    for candidate in KEY_CANDIDATES:
        if os.path.isfile(candidate):
            return open(candidate, encoding="utf-8").read().strip()
    raise SystemExit(
        "resign: no signing key found — mount db-meta/.signing-key at /run/key "
        "or keep it beside MANIFEST.json (dev-only key, never committed)"
    )


def main() -> None:
    patches: dict[str, str] = {}
    for filename in sorted(os.listdir(PATCHES_DIR)):
        if not filename.endswith(".sql"):
            continue
        text = open(os.path.join(PATCHES_DIR, filename), encoding="utf-8").read()
        patches[filename[:-4]] = sha256_hex(normalize_patch_eol(text))

    old = json.load(open(MANIFEST_PATH, encoding="utf-8"))
    body = {
        "version": old.get("version", 1),
        "key_id": old.get("key_id", "dev-python-bricks"),
        "issued_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "patches": patches,
    }
    signed = sign_manifest(body, load_private_key())
    with open(MANIFEST_PATH, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(signed, fh, indent=1, ensure_ascii=False)
        fh.write("\n")
    print(f"resigned: {len(patches)} patches, key {body['key_id']}")


if __name__ == "__main__":
    sys.exit(main())
