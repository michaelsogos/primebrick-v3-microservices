"""Service route surface — make_service_routes derives BOTH the request
routers and /api/v1/openapi.json from ONE declaration. A route that exists
but isn't documented (or vice versa) is impossible by construction.
Importing this module is side-effect free (services are lazy factories).

Mirror of the TS py_boilerplate controllers/http: entities-route.ts declares
the entity CRUD with PER-ACTION permission sentinel lists (never a prefix
object — the sdk reads per-action keys, anything else is invisible to the
machinery); test-actions-route.ts carries the example RPC surface.
"""

from primebrick_sdk.rpc_router import ValidationError
from primebrick_sdk.service_routes import (
    EntityPermissions,
    EntityRouteDecl,
    EntitySchemas,
    EntitySpec,
    ServiceInfo,
    ServiceRoutesInput,
    ServiceTag,
    make_service_routes,
)

from .dal import OWNED_SCHEMAS
from .module_assets import MODULE_ASSETS_ROUTES
from .reason_companions import reason_companion_route_decls
from .rpc_demo import RPC_DEMO_ROUTES
from .services.test_customers import make_test_customers_service
from .services.test_items import make_test_items_service
from .test_actions import TEST_ACTION_ROUTES
from .test_customer_meta import TEST_CUSTOMER_META
from .test_item_meta import TEST_ITEM_META

# permission sentinels — the closed-grammar vocabulary (mirror of the TS
# Permission.AUTHENTICATED_USER / AUTHENTICATED_ADMIN): read surface open
# to any authenticated user, writes admin-only.
READ_PERMS = ["_authenticated_user"]
WRITE_PERMS = ["_authenticated_admin"]


def entity_body(raw):
    """{entity} write envelope — strict, no `translations` sibling
    (piggyback translation writes are gateway-owned; a US entity route
    must not accept them — mirror of the BE entityOnlyWriteBody)."""
    body = raw if isinstance(raw, dict) else {}
    if "translations" in body or not isinstance(body.get("entity"), dict) or isinstance(body.get("entity"), list):
        raise ValidationError("Request body must be { entity: {...} }")
    return {"entity": body["entity"]}


# The declaration surface is TYPED (W-TYPES.1): entities are EntityRouteDecl
# constructions — statically checked by mypy, enforced at construction.
# Never a raw dict: a malformed declaration dies at the constructor.
BOILERPLATE_ENTITY_DECLS = [
    EntityRouteDecl(
        entity_name="test_item",
        spec=EntitySpec(tag="test_items", label="test item"),
        service=make_test_items_service(),
        meta=TEST_ITEM_META,
        # schemas keys are snake_case — the python router vocabulary
        # (the TS reference spells them createBody/updateBody; the python
        # wire output is the measured language-neutral contract either way)
        schemas=EntitySchemas(create_body=entity_body, update_body=entity_body),
        # per-action sentinel lists exactly like the TS reference. Pilot
        # scope honesty: bulk ops stay UNDECLARED — the service does not
        # expose them yet, so the routes simply do not exist (never a
        # registered route without a backing implementation). They grow
        # with the library planes; audit is declared and answers the
        # honest empty page (no trail table in the canonical family).
        permissions=EntityPermissions(
            meta=READ_PERMS,
            list=READ_PERMS,
            get=READ_PERMS,
            create=WRITE_PERMS,
            update=WRITE_PERMS,
            delete=WRITE_PERMS,
            restore=WRITE_PERMS,
            audit=WRITE_PERMS,
        ),
    ),
    # test_customer — the ref-display TARGET demonstration (W-REFJOIN): served
    # as a plain CRUD entity so the end-user flow is real — create a customer,
    # point a test_item at it, read the item carrying customer_uuid_name
    # rendered off THIS entity's display template.
    EntityRouteDecl(
        entity_name="test_customer",
        spec=EntitySpec(tag="test_customers", label="test customer"),
        service=make_test_customers_service(),
        meta=TEST_CUSTOMER_META,
        schemas=EntitySchemas(create_body=entity_body, update_body=entity_body),
        permissions=EntityPermissions(
            meta=READ_PERMS,
            list=READ_PERMS,
            get=READ_PERMS,
            create=WRITE_PERMS,
            update=WRITE_PERMS,
            delete=WRITE_PERMS,
            restore=WRITE_PERMS,
        ),
    ),
]

# @ReasonOf companion surface (W-RSN.2) — the auto-derived dict administration
# entities: ONE scan of the entity registry at class-load derives every
# companion's typed decl (mirror of the reference builtin factory). Never
# hand-declared: a brick author binds reason_of on a column and the whole
# surface lights up by construction — empty when nothing binds.
BOILERPLATE_ENTITY_DECLS = BOILERPLATE_ENTITY_DECLS + reason_companion_route_decls()


def build_route_handler():
    return make_service_routes(
        ServiceRoutesInput(
            schemas=OWNED_SCHEMAS,
            info=ServiceInfo(
                title="Boilerplate Catalog",
                version="0.1.0",
                description="Microservice py_boilerplate — test_item entity CRUD (rename on clone)",
            ),
            server_url="http://localhost:3020",
            tags=[
                ServiceTag(name="test_items", description="Example entity — replace with your domain entities"),
                ServiceTag(name="test", description="Example RPC actions — replace with your domain actions"),
                ServiceTag(name="rpc-demo", description="Custom-page demo channel — the RPC surface fe/boilerplate-pages.js invokes"),
                ServiceTag(name="module-assets", description="Module frontend assets (remote page chunks)"),
            ],
            entities=BOILERPLATE_ENTITY_DECLS,
            rpc=[TEST_ACTION_ROUTES, RPC_DEMO_ROUTES, MODULE_ASSETS_ROUTES],
        )
    )
