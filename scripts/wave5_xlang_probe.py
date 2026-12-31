"""wave-5 cross-language custody probe — runs INSIDE the py-boilerplate container.

The decisive end-user proof: a python service opens the vault row that the
TypeScript custody machinery sealed, byte-exact, through the REAL mesh
rendezvous — and derives the same bus key bit for bit. Wire: JSON lines on
stdout — {"scene", "ok", "detail"}.

argv[1] = reference key hex emitted by the TS driver (derivation continuity)
argv[2] = expected plaintext material
argv[3] = xlang generation
"""
import asyncio
import json
import os
import sys

sys.path.insert(0, "/mnt/host/d/git/primebrick/_lanes/py/primebrick-v3-sdk-py/src")
sys.path.insert(0, "/mnt/host/d/git/primebrick/_lanes/py/primebrick-v3-core-py/src")

import psycopg

from primebrick_sdk.kms_mesh import MeshRootStore, sync_mesh_from_infra, anchor_exists_pg, max_anchor_generation_pg
from primebrick_sdk.secret_vault import SecretVaultReader, VaultUnwrapUnavailableError
from primebrick_core.fabric_crypto import derive_message_key

TEST_SCOPE = "global"
TEST_NAME = "spec_wave5_message_key_material"

REDIS_HOST = os.environ.get("REDIS_HOST", "redis")
REDIS_PORT = int(os.environ.get("REDIS_PORT", "6379"))


def emit(scene, ok, detail):
    sys.stdout.write(json.dumps({"scene": scene, "ok": ok, "detail": detail}) + "\n")
    sys.stdout.flush()


def redis_get_sync(key):
    import redis as redis_lib

    client = redis_lib.Redis(host=REDIS_HOST, port=REDIS_PORT, socket_timeout=5)
    value = client.get(key)
    client.close()
    return value.decode("utf-8") if isinstance(value, bytes) else value


class AsyncPoolShim:
    """Structural async query port over the sync psycopg connection — the
    same shape the brick dal supplies to the reader in production."""

    def __init__(self, conn):
        self._conn = conn

    async def query(self, text, params):
        cur = self._conn.execute(text, params)
        if cur.description is None:
            return []
        cols = [d.name if hasattr(d, "name") else d[0] for d in cur.description]
        return [dict(zip(cols, row)) for row in cur.fetchall()]


async def main():
    ref_hex = sys.argv[1]
    expected_material = sys.argv[2]
    xlang_gen = int(sys.argv[3])

    database_url = os.environ["DATABASE_URL"]
    conn = psycopg.connect(database_url, autocommit=True)

    def pg_execute(sql, params):
        cur = conn.execute(sql, params)
        if cur.description is None:
            return []
        cols = [d.name if hasattr(d, "name") else d[0] for d in cur.description]
        return [dict(zip(cols, row)) for row in cur.fetchall()]

    # mesh sync from the real rendezvous — the same substrate every service uses
    store = MeshRootStore()

    def run_sync():
        return sync_mesh_from_infra(
            store,
            redis_get_sync,
            lambda: anchor_exists_pg(pg_execute),
            max_anchor_generation=lambda: max_anchor_generation_pg(pg_execute),
        )

    outcome = await asyncio.to_thread(run_sync)
    emit("py-mesh-sync", outcome.get("action") == "adopted", {"action": outcome.get("action"), "generation": outcome.get("generation")})

    pool = AsyncPoolShim(conn)

    # ── P1: python opens the TS-sealed row — byte-exact plaintext
    reader = SecretVaultReader(pool, "system", mesh_store=store)
    material = await reader.read_generations(TEST_SCOPE, TEST_NAME)
    plaintext = (material or {}).get("generations", {}).get(str(xlang_gen))
    emit(
        "p1-python-opens-ts-blob",
        plaintext == expected_material,
        {"match": plaintext == expected_material, "found": plaintext is not None},
    )

    # ── P2: derivation continuity — the python-derived bus key is bit-identical
    #         to the TS reference derivation of the same material+generation
    if plaintext:
        key = derive_message_key("pb-mkroot-v1:8f3c2a91e47b4d06f1a593c7d28b4e05a6c1f902d7b3485e96a0c3d51f2e7b89", plaintext, xlang_gen)
        hex_key = key.hex() if isinstance(key, (bytes, bytearray)) else bytes(key).hex()
        emit("p2-derivation-continuity", hex_key == ref_hex, {"match": hex_key == ref_hex})
    else:
        emit("p2-derivation-continuity", False, {"reason": "no plaintext from p1"})

    # ── P3: reader WITHOUT mesh store on wrapped rows — typed error, never silent
    bare_reader = SecretVaultReader(pool, "system")
    code = ""
    try:
        await bare_reader.read_generations(TEST_SCOPE, TEST_NAME)
    except VaultUnwrapUnavailableError as exc:
        code = str(exc)
    except Exception as exc:
        code = f"unexpected: {exc}"
    emit("p3-no-mesh-typed-error", "VAULT_UNWRAP_UNAVAILABLE" in code, {"code": code[:90]})

    # ── P4: envelope crypto roundtrip — AES-256-GCM seal/open with the
    #         custody-opened derived key, the bus encryption path end-to-end
    if plaintext:
        try:
            from primebrick_core.fabric_crypto import seal_envelope, open_envelope

            key = derive_message_key("pb-mkroot-v1:8f3c2a91e47b4d06f1a593c7d28b4e05a6c1f902d7b3485e96a0c3d51f2e7b89", plaintext, xlang_gen)
            plaintext_frame = b'{"p":{"proof":"wave5-xlang","n":42},"h":{}}'
            iv = b"xlang-probe1"  # 12 bytes, fixed test iv — roundtrip proof only
            envelope = seal_envelope(key, xlang_gen, plaintext_frame, iv)
            opened = open_envelope(envelope, lambda g: key if g == xlang_gen else None)
            payload = opened.payload if hasattr(opened, "payload") else None
            proof_ok = isinstance(payload, dict) and payload.get("proof") == "wave5-xlang"
            emit("p4-python-envelope-roundtrip", proof_ok, {"roundtrip": proof_ok})
        except Exception as exc:
            emit("p4-python-envelope-roundtrip", False, {"error": str(exc)[:120]})
    else:
        emit("p4-python-envelope-roundtrip", False, {"reason": "no plaintext from p1"})

    # teardown — the xlang row is mine: zero-residue chain completed
    conn.execute(
        "DELETE FROM system.secret_vault_generations WHERE scope=%s AND name=%s AND generation=%s",
        [TEST_SCOPE, TEST_NAME, xlang_gen],
    )
    cur = conn.execute(
        "SELECT count(*) FROM system.secret_vault_generations WHERE scope=%s AND name=%s",
        [TEST_SCOPE, TEST_NAME],
    )
    residue = cur.fetchone()[0]
    emit("py-teardown-zero-residue", residue == 0, {"residue": residue})

    conn.close()


try:
    asyncio.run(main())
except Exception as exc:
    emit("py-driver-fatal", False, str(exc)[:200])
    sys.exit(1)
