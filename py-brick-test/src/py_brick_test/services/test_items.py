"""test_items service — the example domain service (replace on clone).
Transport-free async functions consumed by the entity router; every write
goes through the governed dal-py write path (audit columns stamped by the
engine, never by hand). Sync psycopg calls dispatch through
asyncio.to_thread — the event loop never stalls on I/O.
"""

import asyncio

from primebrick_dal.executor import (
    execute_add,
    execute_delete,
    execute_find,
    execute_find_by_uuid,
    execute_restore,
    execute_update,
)

from ..dal import dal_pool
from ..entities import TEST_ITEM_META

ACTOR_SYSTEM = "system@primebrick.local"


def _conn():
    return dal_pool().raw


def _actor(ctx_user=None):
    if ctx_user and ctx_user.get("email"):
        return ctx_user["email"]
    return ACTOR_SYSTEM


async def list_items(query, user=None):
    filters = (query or {}).get("filters")
    rows = await asyncio.to_thread(execute_find, _conn(), TEST_ITEM_META, filters=filters, throw_if_not_found=False)
    return {"rows": rows, "count": len(rows)}


async def get_item(uuid, user=None):
    return await asyncio.to_thread(execute_find_by_uuid, _conn(), TEST_ITEM_META, uuid)


async def create_item(entity, user=None):
    return await asyncio.to_thread(execute_add, _conn(), TEST_ITEM_META, entity, _actor(user))


async def update_item(uuid, entity, user=None):
    payload = dict(entity)
    payload["uuid"] = uuid
    return await asyncio.to_thread(execute_update, _conn(), TEST_ITEM_META, payload, _actor(user))


async def delete_item(uuid, version, reasons=None, user=None):
    payload = {"uuid": uuid, "version": version, "reasons": reasons}
    return await asyncio.to_thread(execute_delete, _conn(), TEST_ITEM_META, payload, _actor(user))


async def restore_item(uuid, version, reasons=None, user=None):
    payload = {"uuid": uuid, "version": version, "reasons": reasons}
    return await asyncio.to_thread(execute_restore, _conn(), TEST_ITEM_META, payload, _actor(user))


async def purge_item(uuid, version, user=None):
    payload = {"uuid": uuid, "version": version}
    return await asyncio.to_thread(execute_delete, _conn(), TEST_ITEM_META, payload, _actor(user))


def make_test_items_service():
    """The entity-router-facing service — a plain dict of async functions,
    the exact shape the conformance fixtures measure."""
    return {
        "list": list_items,
        "get": get_item,
        "create": create_item,
        "update": update_item,
        "delete": delete_item,
        "restore": restore_item,
        "purge": purge_item,
    }
