"""test_items service — the example domain service (replace on clone).

Mirror of the TS boilerplate `TestItemsService extends DomainService`:
fifteen lines of pure declaration there, the same shape here — the entity
decl + the served meta fragment + the actor fact; EVERYTHING else (query
contract, write guards, audit stamping, DTO shaping) is library machinery
measured in the fabric-spec, never reimplemented in the brick.

Construction is I/O-free by doctrine (mirror of the TS lazy `getDal()`
seam): the psycopg connection resolves on FIRST USE, never at factory
time — the construction spec proves the factory builds with no live dal.
Sync psycopg calls dispatch through asyncio.to_thread — the event loop
never stalls on I/O.
"""

import asyncio

from primebrick_dal.entity_service import make_entity_service

from ..dal import dal_pool
from ..entities import TEST_ITEM_DECL
from ..test_item_meta import TEST_ITEM_META

# actor honesty (pilot scope, plan §13.71): the TS reference resolves the
# per-request user through its async-context machinery — a plane python
# does not carry yet. The brick stamps the service actor identity in the
# governed `system:<code>` convention — the audit-actors join machinery
# resolves it to the service display name exactly like a real user uuid.
ACTOR = "system:boilerplate"

_svc = None


def _entity_service():
    """The memoized composition — built on first use, never at import or
    factory time. make_entity_service is the python mirror of the TS
    `dal.entityService(cfg)`: list + write planes over one declaration."""
    global _svc
    if _svc is None:
        _svc = make_entity_service(
            dal_pool().raw,
            entity=TEST_ITEM_DECL,
            meta=TEST_ITEM_META,
            actor=lambda: ACTOR,
        )
    return _svc


async def list_items(query):
    return await asyncio.to_thread(_entity_service().list, query)


async def get_item(uuid):
    return await asyncio.to_thread(_entity_service().get, uuid)


async def create_item(entity):
    return await asyncio.to_thread(_entity_service().create, entity)


async def update_item(uuid, entity):
    return await asyncio.to_thread(_entity_service().update, uuid, entity)


async def delete_item(uuid, version, reasons=None):
    return await asyncio.to_thread(_entity_service().delete, uuid, version, reasons)


async def restore_item(uuid, version, reasons=None):
    return await asyncio.to_thread(_entity_service().restore, uuid, version, reasons)


async def audit_item(uuid, page, limit):
    return await asyncio.to_thread(_entity_service().audit, uuid, page, limit)


def make_test_items_service():
    """The entity-router-facing service — a plain dict of async functions
    plus the capability facets, the exact shape the conformance fixtures
    measure. I/O-free by construction: nothing here touches the dal.

    Capability honesty: `audit_actors`/`check_exists`/bulk/duplicate are
    NOT exposed — the router's capability-derived registration simply
    never registers those routes, so every served route is backed by a
    real implementation. They grow with the library planes, never ahead.
    `auditable` is True — test_item carries audit columns (collaboration
    enabled in the served meta); there is no trail table, and the audit
    read answers the honest empty page."""
    return {
        # persistence facet — mirror of the TS DomainService `tableName` getter:
        # the nav derivation builds leaf paths from it (structural recognition,
        # never import-based). Pure declaration fact, I/O-free by construction.
        "table_name": TEST_ITEM_DECL.table,
        "list": list_items,
        "get": get_item,
        "create": create_item,
        "update": update_item,
        "delete": delete_item,
        "restore": restore_item,
        "audit": audit_item,
        "auditable": True,
    }
