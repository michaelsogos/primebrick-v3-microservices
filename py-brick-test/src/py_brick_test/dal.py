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

OWNED_SCHEMAS = ["py_brick_test"]

_conn = None


def init_dal():
    """Open the psycopg connection — first boot side effect, sync by design
    (the boot orchestrator calls it before the event loop serves traffic)."""
    global _conn
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL missing — the only env-sourced setting")
    _conn = psycopg.connect(url, autocommit=True)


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
