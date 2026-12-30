"""reason_companions — the brick-side mounting of the @ReasonOf companion
auto-derivation (W-RSN.2). Mirror of the reference builtin decl factory
(`builtin/reason-companions-decl.ts`): the brick never declares companions
by hand — ONE scan of the entity registry derives every binding, and for
each companion this module composes the typed EntityRouteDecl the route
surface mounts: generic entity service + closed-set validators + per-owner
RBAC permission grammar + the served meta. The declaration point stays the
entity class alone: a brick author binds `reason_of` on a column and the
whole administration surface lights up by construction.

RBAC mirror (reference Q2 — the audit-trail model): PER OWNING ENTITY,
never per companion — every L1/L2 companion of one entity shares ONE read
+ ONE write permission:
  `<ns>.<ownerEntity>.reasons.read.all`  — meta/list/get/audit
  `<ns>.<ownerEntity>.reasons.write`     — every write op

Importing this module is side-effect free (services are lazy factories —
the psycopg connection resolves on first use, exactly like test_items).
"""

import asyncio

from primebrick_dal.entity_service import make_entity_service
from primebrick_dal.reason_companions import (
    companion_meta,
    derive_reason_companions,
    v_graph_body,
    v_vocab_body,
)
from primebrick_sdk.service_routes import (
    EntityPermissions,
    EntityRouteDecl,
    EntitySchemas,
    EntitySpec,
)

from .dal import dal_pool, mesh_custody
from .entities import ENTITY_REGISTRY

# actor honesty — the same governed `system:<code>` convention test_items
# stamps (the audit-actors join machinery resolves it identically).
ACTOR = "system:py_boilerplate"

# the derivation runs ONCE at class-load — pure scan of the registry,
# never runtime-created rows. Mirror of withReasonCompanions(ENTITY_REGISTRY).
REASON_COMPANION_BINDINGS = derive_reason_companions(ENTITY_REGISTRY)


class CompanionEntityService:
    """The generic entity-router-facing service of ONE companion — the same
    async-dispatch shape test_items carries (sync psycopg confined to
    asyncio.to_thread — the event loop never stalls on I/O), derived
    programmatically instead of hand-written because the companion inventory
    itself is derived. Construction is I/O-free by doctrine: the composition
    memoizes on first use."""

    auditable = True

    def __init__(self, decl, meta, entity_api_name):
        self._decl = decl
        self._meta = meta
        self._entity_api_name = entity_api_name
        self.table_name = decl.table
        self._svc = None

    def _entity_service(self):
        if self._svc is None:
            from primebrick_sdk.nats_events import get_entity_event_port

            self._svc = make_entity_service(
                dal_pool().raw,
                entity=self._decl,
                meta=self._meta,
                actor=lambda: ACTOR,
                # companions carry no secured columns — the custody port is
                # never consulted; passed for uniformity with the family
                # (zero-cost presence).
                fle_custody=mesh_custody(),
                event_port=get_entity_event_port(),
                entity_api_name=self._entity_api_name,
            )
        return self._svc

    async def list(self, query):
        return await asyncio.to_thread(self._entity_service().list, query)

    async def get(self, uuid):
        return await asyncio.to_thread(self._entity_service().get, uuid)

    async def create(self, entity):
        return await asyncio.to_thread(self._entity_service().create, entity)

    async def update(self, uuid, entity):
        return await asyncio.to_thread(self._entity_service().update, uuid, entity)

    async def delete(self, uuid, version, reasons=None):
        return await asyncio.to_thread(self._entity_service().delete, uuid, version, reasons)

    async def restore(self, uuid, version, reasons=None):
        return await asyncio.to_thread(self._entity_service().restore, uuid, version, reasons)

    async def bulk_delete(self, body, reasons=None):
        return await asyncio.to_thread(self._entity_service().bulk_delete, body, reasons)

    async def bulk_restore(self, body, reasons=None):
        return await asyncio.to_thread(self._entity_service().bulk_restore, body, reasons)

    async def bulk_update(self, merged):
        return await asyncio.to_thread(self._entity_service().bulk_update, merged)

    async def audit(self, uuid, page, limit):
        return await asyncio.to_thread(self._entity_service().audit, uuid, page, limit)


def _companion_route_decl(binding, kind):
    """Compose the typed route decl of ONE companion — structural mirror of
    the reference companionDecl: entity service + meta + closed validators +
    per-owner permission grammar, all derived from the binding facts."""
    ns = binding.owner_schema
    entity_name = binding.vocab_entity_name if kind == "vocab" else binding.graph_entity_name
    decl = binding.vocab_decl if kind == "vocab" else binding.graph_decl
    meta = companion_meta(ns, entity_name, decl, kind)
    read_perm = f"{ns}.{binding.owner_entity_name}.reasons.read.all"
    write_perm = f"{ns}.{binding.owner_entity_name}.reasons.write"
    v_body = v_vocab_body if kind == "vocab" else v_graph_body
    return EntityRouteDecl(
        entity_name=entity_name,
        spec=EntitySpec(tag=entity_name, label=entity_name.replace("_", " ")),
        service=CompanionEntityService(decl, meta, entity_name),
        meta=meta,
        schemas=EntitySchemas(
            create_body=lambda raw, _v=v_body, _n=entity_name: _v(raw, _n, False),
            update_body=lambda raw, _v=v_body, _n=entity_name: _v(raw, _n, True),
        ),
        permissions=EntityPermissions(
            meta=[read_perm],
            list=[read_perm],
            get=[read_perm],
            audit=[read_perm],
            create=[write_perm],
            update=[write_perm],
            delete=[write_perm],
            restore=[write_perm],
            bulkDelete=[write_perm],
            bulkRestore=[write_perm],
            bulkUpdate=[write_perm],
        ),
    )


def reason_companion_route_decls():
    """Every companion's typed route decl — graph first then vocabulary,
    exactly the reference emission order. Empty when no registered entity
    binds a reason column: the derivation is inert by construction."""
    out = []
    for binding in REASON_COMPANION_BINDINGS:
        out.append(_companion_route_decl(binding, "graph"))
        out.append(_companion_route_decl(binding, "vocab"))
    return out
