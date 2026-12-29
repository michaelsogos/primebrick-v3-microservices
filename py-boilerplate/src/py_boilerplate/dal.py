"""Dal gateway bootstrap — the ONLY module allowed to own the psycopg
connection (see .devin/check-standards.json -> dal-access/pg-driver).
The env contract (DATABASE_URL only) is enforced at boot; the owned schema
list is service identity declared as CODE in OWNED_SCHEMAS — deliberately
not env-configurable.

Threading model: psycopg3 connections serialize concurrent use internally;
every blocking call is dispatched through asyncio.to_thread so the event
loop never stalls. One connection, one loop — the honest microservice
shape; scale-out happens by running more service instances, not by
pooling inside the process.
"""

import asyncio
import os

import psycopg  # standards-exempt: pg-driver — this IS the dal gateway module, the one sanctioned seam

OWNED_SCHEMAS = ["py_boilerplate"]

_conn = None

# ── FLE mesh custody wiring (W-FLE.3) — python mirror of crm/src/db/dal.ts ──
# The mesh RAM store is a module singleton constructed with ZERO I/O so the
# custody port can be threaded into entity services at composition time; the
# rendezvous material fills at sync time (boot on_ready + rotation hints).
# Until a sync succeeds every secured write fails closed — exactly as the
# reference anatomy binds (piece 11 point 3/F11.3).
_mesh_store = None
_mesh_custody = None


def mesh_custody():
    """The custody port for entity-service composition — constructed I/O-free,
    memoized. The port identity stays stable across syncs: the store fills
    INSIDE, the object never swaps."""
    global _mesh_store, _mesh_custody
    if _mesh_custody is None:
        from primebrick_sdk.kms_mesh import MeshDekCustody, MeshRootStore

        _mesh_store = MeshRootStore()
        _mesh_custody = MeshDekCustody(_mesh_store)
    return _mesh_custody


async def sync_boilerplate_mesh():
    """Mesh boot/hint sync — pull the rendezvous root + the PG-metadata
    anchor-seal fact into the RAM view. Best-effort by design: a failed sync
    never crashes the boot — non-secured traffic is untouched, secured writes
    keep failing closed until a sync succeeds. Idempotent and monotonic: safe
    to re-run on hint events."""
    from primebrick_sdk.redis_client import get_redis_client

    redis = get_redis_client()
    if redis is None or _mesh_store is None:
        print("[fle] mesh sync skipped — redis client or mesh store unavailable", flush=True)
        return

    def run():
        from primebrick_sdk.kms_mesh import (
            anchor_exists_pg,
            max_anchor_generation_pg,
            sync_mesh_from_infra,
        )

        def pg_execute(sql, params):
            cur = _conn.execute(sql, params)
            if cur.description is None:
                return []
            cols = [d.name if hasattr(d, "name") else d[0] for d in cur.description]
            return [dict(zip(cols, row)) for row in cur.fetchall()]

        def redis_get(key):
            return redis.get(key)

        def redis_set_nx(key, value):
            return bool(redis.set(key, value, nx=True))

        return sync_mesh_from_infra(
            _mesh_store,
            redis_get,
            lambda: anchor_exists_pg(pg_execute),
            redis_set_nx=redis_set_nx,
            max_anchor_generation=lambda: max_anchor_generation_pg(pg_execute),
        )

    try:
        outcome = await asyncio.to_thread(run)
        print(f"[fle] mesh sync resolved: {outcome}", flush=True)
    except Exception as err:
        print(f"[fle] mesh sync failed — custody stays fail-closed until a sync succeeds: {err}", flush=True)


def cached_repository():
    """The key-access cache door — python mirror of the reference repoDecorator
    wiring (dal-gateway.ts:50-66, withCache applied at the dal bootstrap):
    a Repository facade wrapped with_cache over the process cache port.
    Brick authors consume it for hot key-access reads — find_by_uuid is the
    ONE cache-reading finder (the entity get wire stays DB-first by design,
    freshness-critical exactly like the reference); writes through it
    invalidate. When redis was never wired the door degrades to the bare
    repository — pass-through by construction, the cache is a feature never
    a requirement."""
    from primebrick_dal.repository import Repository
    from primebrick_sdk.cache import get_cache_port, with_cache
    from primebrick_sdk.logger import logger

    repo = Repository(_conn)
    port = get_cache_port()
    if port is None:
        return repo
    return with_cache(repo, port, logger)


def init_dal():
    """Open the psycopg connection — first boot side effect, sync by design
    (the boot orchestrator calls it before the event loop serves traffic).
    Also constructs the mesh store/custody I/O-free here — exact mirror of
    the reference crm/dal.ts initDal: boot-time construction guarantees the
    store EXISTS before the on_ready sync fills it, whatever the service
    composition timing (services compose lazily on first request)."""
    global _conn
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL missing — the only env-sourced setting")
    _conn = psycopg.connect(url, autocommit=True)
    mesh_custody()


async def dal_close():
    global _conn
    if _conn is not None:
        conn, _conn = _conn, None
        await asyncio.to_thread(conn.close)


def dal_pool():
    """The async facade the boot orchestrator (vault reader, migration
    engine adapter, health probe) consumes."""
    return PgPool(_conn)


class PgPool:
    """Async facade over the psycopg sync connection — the shape
    create_microservice's orchestration expects (async query)."""

    def __init__(self, conn):
        self._conn = conn

    async def query(self, text, params=None):
        return await asyncio.to_thread(self._query_sync, text, params)

    def _query_sync(self, text, params):
        cur = self._conn.execute(text, params or ())
        if cur.description is None:
            return []
        cols = [d.name if hasattr(d, "name") else d[0] for d in cur.description]
        return [dict(zip(cols, row)) for row in cur.fetchall()]

    @property
    def raw(self):
        return self._conn


async def db_banner():
    pool = dal_pool()
    rows = await pool.query("SELECT version() AS v")
    version = rows[0]["v"] if rows else "unknown"
    short = version.split(" ")[1] if " " in version else version
    return {"name": "PostgreSQL", "version": short, "url": "127.0.0.1:5432"}
