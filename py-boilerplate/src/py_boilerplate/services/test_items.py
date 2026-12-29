"""test_items service — the example domain service (replace on clone).

Mirror of the TS py_boilerplate `TestItemsService extends DomainService`:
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

from ..dal import dal_pool, mesh_custody
from ..entities import TEST_ITEM_DECL, TestItemEntity
from ..test_item_meta import TEST_ITEM_META

# actor honesty (pilot scope, plan §13.71): the TS reference resolves the
# per-request user through its async-context machinery — a plane python
# does not carry yet. The brick stamps the service actor identity in the
# governed `system:<code>` convention — the audit-actors join machinery
# resolves it to the service display name exactly like a real user uuid.
ACTOR = "system:py_boilerplate"

_svc = None


def _entity_service():
    """The memoized composition — built on first use, never at import or
    factory time. make_entity_service is the python mirror of the TS
    `dal.entityService(cfg)`: list + write planes over one declaration."""
    global _svc
    if _svc is None:
        # entity-events emission binding (W-EV.1) — the process singleton the
        # boot wiring (or the in-process spec wiring) installs; read ONCE at
        # composition time exactly like the reference initDal-time assignment.
        # None before wiring: writes are eventless by construction.
        from primebrick_sdk.nats_events import get_entity_event_port
        from primebrick_sdk.cache import cache_integration_for

        _svc = make_entity_service(
            dal_pool().raw,
            entity=TEST_ITEM_DECL,
            meta=TEST_ITEM_META,
            actor=lambda: ACTOR,
            # FLE custody port (W-FLE.3) — the same singleton the boot syncs
            # fill; constructed I/O-free here, fail-closed until the first
            # mesh sync succeeds. Entities without secured columns never
            # consult it (zero-cost presence).
            fle_custody=mesh_custody(),
            event_port=get_entity_event_port(),
            # cache plane (W-CACHE.2) — the decoration-driven integration:
            # TestItemEntity carries @cached(300_000), so reads populate
            # redis and writes evict. None when redis is unwired — the
            # service never changes behavior (best-effort contract).
            cache_integration=cache_integration_for(TestItemEntity),
            entity_api_name="test_item",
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


async def bulk_delete_items(body, reasons=None):
    return await asyncio.to_thread(_entity_service().bulk_delete, body, reasons)


async def bulk_restore_items(body, reasons=None):
    return await asyncio.to_thread(_entity_service().bulk_restore, body, reasons)


async def bulk_update_items(merged):
    return await asyncio.to_thread(_entity_service().bulk_update, merged)


async def restore_item(uuid, version, reasons=None):
    return await asyncio.to_thread(_entity_service().restore, uuid, version, reasons)


async def audit_item(uuid, page, limit):
    return await asyncio.to_thread(_entity_service().audit, uuid, page, limit)


async def anonymize_item(uuid, actor=None):
    """The oblio (piece 9 ratified — crypto-shredding), mirror of the CRM
    reference `CustomersService.anonymize` adapted to the py_boilerplate facts:
    test_item carries NO ownership chain (single-entity target set) and NO
    audit trail table (the canonical family is audit_trail=False), so the
    operation is the platform primitive alone inside ONE transaction —
    key destruction + anonymized_at stamping commit together, a crash
    mid-op can never leave a half-shredded row.

    Contract mirrors the reference exactly:
    - idempotent: an already-erased row is a success no-op
      (`already_anonymized: true`, chain_rows 0) — the operator repeating
      the click must never see an error for a state already correct;
    - the pre-read runs through the owning service composition with
      deleted_records INCLUDED — soft-deleted rows are targets like any
      other (the trash is not oblivion);
    - the RAM query index aligns inside the primitive (in-process mirror
      of the reference event-drain coherence): a hot-column query never
      serves shredded plaintext after the oblio returns.
    """
    from datetime import datetime, timezone

    from primebrick_dal.executor import js_iso

    def run():
        svc = _entity_service()
        row = svc.get(uuid, throw_if_not_found=False, deleted_records="INCLUDED")
        if row is None:
            from primebrick_sdk.rpc_router import ValidationError

            raise ValidationError(
                f"test_item {uuid} not found",
                internal_code="ANONYMIZE_TARGET_NOT_FOUND",
            )
        if row.get("anonymized_at") is not None:
            return {
                "anonymized": True,
                "already_anonymized": True,
                "anonymized_at": row["anonymized_at"],
                "chain_rows": 0,
            }
        stamp = datetime.now(timezone.utc)
        # the platform primitive inside the governed transaction boundary
        # (W-EV.1) — mirror of the reference `svc.transaction(txRepo => …)`:
        # the domain owns the boundary exactly like before, but the oblivio
        # now flows through the emission-capable service layer, so the thin
        # per-row update event buffers inside the tx and drains post-COMMIT —
        # the propagation never precedes the durable write, and a rolled-back
        # oblio never reaches the bus.
        svc.transaction(
            lambda tx_svc: tx_svc.obliviate_rows(
                [{"schema": TEST_ITEM_DECL.schema, "table": TEST_ITEM_DECL.table, "uuid": str(uuid)}],
                actor=actor or ACTOR,
            )
        )
        return {
            "anonymized": True,
            "already_anonymized": False,
            "anonymized_at": js_iso(stamp),
            "chain_rows": 0,
        }

    return await asyncio.to_thread(run)


class TestItemsService:
    """The entity-router-facing service — a typed object satisfying the
    EntityServiceLike protocol (W-TYPES.1), never a dict of functions.
    I/O-free by construction: nothing here touches the dal.

    Capability honesty: `audit_actors`/`check_exists`/duplicate are NOT exposed — the routes may register
    (permission-derived), but every served route is backed by a real
    implementation and these grow with the library planes, never ahead.
    `bulk_delete` (W-EV.3a), `bulk_restore` (W-EV.3b) and `bulk_update`
    (W-EV.3c) ARE exposed — the atomic temp-table bulk trio with thin
    batch-correlated events; the update carries the FLE reseal inside the
    same transaction.
    `auditable` is True — test_item carries audit columns (collaboration
    enabled in the served meta); there is no trail table, and the audit
    read answers the honest empty page."""

    # persistence facet — mirror of the TS DomainService `tableName` getter:
    # the nav derivation builds leaf paths from it (structural recognition,
    # never import-based). Pure declaration fact, I/O-free by construction.
    table_name = TEST_ITEM_DECL.table
    auditable = True

    def register_ref_display(self, display):
        """The W-REFJOIN sink — the route composition feeds the materialized
        display template here at module load, before any service build.
        I/O-free by construction: the registry is a process-local map."""
        from primebrick_dal.entity_registry import register_entity_service

        register_entity_service(TEST_ITEM_DECL, display, key="test_item")

    async def list(self, query):
        return await list_items(query)

    async def get(self, uuid):
        return await get_item(uuid)

    async def create(self, entity):
        return await create_item(entity)

    async def update(self, uuid, entity):
        return await update_item(uuid, entity)

    async def delete(self, uuid, version, reasons=None):
        return await delete_item(uuid, version, reasons)

    async def bulk_delete(self, body, reasons=None):
        return await bulk_delete_items(body, reasons)

    async def bulk_restore(self, body, reasons=None):
        return await bulk_restore_items(body, reasons)

    async def bulk_update(self, merged):
        return await bulk_update_items(merged)

    async def restore(self, uuid, version, reasons=None):
        return await restore_item(uuid, version, reasons)

    async def audit(self, uuid, page, limit):
        return await audit_item(uuid, page, limit)


def make_test_items_service():
    return TestItemsService()
