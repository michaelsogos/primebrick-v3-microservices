"""test_customers service — the ref-display TARGET demonstration service
(W-REFJOIN). Same composition doctrine as test_items: fifteen lines of pure
declaration, every behavioral plane is library machinery.

The W-REFJOIN-specific fact: `register_ref_display` — the sink the route
composition calls at module load with the meta-derived display template
(resolve_display_template(TEST_CUSTOMER_META) — "${ragione_sociale} (${codice})"),
BEFORE any service construction. The registry merge rule (never downgrade)
keeps it when the lazy service build self-registers later — exactly the
reference ordering (service-routes.ts:313 → entity-service.ts:793).
"""

import asyncio

from primebrick_dal.entity_registry import register_entity_service
from primebrick_dal.entity_service import make_entity_service

from ..dal import dal_pool, mesh_custody
from ..entities import TEST_CUSTOMER_DECL
from ..test_customer_meta import TEST_CUSTOMER_META

ACTOR = "system:py_boilerplate"

_svc = None


def _entity_service():
    global _svc
    if _svc is None:
        from primebrick_sdk.nats_events import get_entity_event_port

        _svc = make_entity_service(
            dal_pool().raw,
            entity=TEST_CUSTOMER_DECL,
            meta=TEST_CUSTOMER_META,
            actor=lambda: ACTOR,
            fle_custody=mesh_custody(),
            event_port=get_entity_event_port(),
            entity_api_name="test_customer",
        )
    return _svc


async def list_customers(query):
    return await asyncio.to_thread(_entity_service().list, query)


async def get_customer(uuid):
    return await asyncio.to_thread(_entity_service().get, uuid)


async def create_customer(entity):
    return await asyncio.to_thread(_entity_service().create, entity)


async def update_customer(uuid, entity):
    return await asyncio.to_thread(_entity_service().update, uuid, entity)


async def delete_customer(uuid, version, reasons=None):
    return await asyncio.to_thread(_entity_service().delete, uuid, version, reasons)


async def restore_customer(uuid, version, reasons=None):
    return await asyncio.to_thread(_entity_service().restore, uuid, version, reasons)


class TestCustomersService:
    """The entity-router-facing service — typed object satisfying the
    EntityServiceLike protocol, I/O-free by construction. Capability honesty:
    the demonstration surface is the CRUD quintet + restore; bulk/audit
    planes grow with the library, never ahead."""

    table_name = TEST_CUSTOMER_DECL.table
    auditable = True

    def register_ref_display(self, display):
        """The W-REFJOIN sink — the route composition feeds the materialized
        display template here at module load; the registry carries it for
        every @Ref join resolution. I/O-free by construction (the registry
        is a process-local map, never a database touch)."""
        register_entity_service(TEST_CUSTOMER_DECL, display, key="test_customer")

    async def list(self, query):
        return await list_customers(query)

    async def get(self, uuid):
        return await get_customer(uuid)

    async def create(self, entity):
        return await create_customer(entity)

    async def update(self, uuid, entity):
        return await update_customer(uuid, entity)

    async def delete(self, uuid, version, reasons=None):
        return await delete_customer(uuid, version, reasons)

    async def restore(self, uuid, version, reasons=None):
        return await restore_customer(uuid, version, reasons)


def make_test_customers_service():
    return TestCustomersService()
