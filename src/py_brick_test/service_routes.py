"""Service route surface — make_service_routes derives BOTH the request
routers and /api/v1/openapi.json from ONE declaration. A route that exists
but isn't documented (or vice versa) is impossible by construction.
Importing this module is side-effect free (services are lazy factories).
"""

from primebrick_sdk.service_routes import make_service_routes

from .dal import OWNED_SCHEMAS
from .services.test_items import make_test_items_service

BOILERPLATE_ENTITY_DECLS = [
    {
        "entity_name": "test_item",
        "service": make_test_items_service(),
        "meta": {
            "label": "Test item",
            "entities_ns": "py_brick_test.entities.test_item",
            "columns": [
                {"key": "name", "type": "string", "label": "Name"},
                {"key": "note", "type": "string", "label": "Note"},
                {"key": "enabled", "type": "boolean", "label": "Enabled"},
            ],
            "default_sort": {"key": "updated_at", "dir": "desc"},
        },
        "permissions": {"prefix": "py_brick_test.test_item"},
    }
]


def build_route_handler():
    return make_service_routes({
        "schemas": OWNED_SCHEMAS,
        "info": {
            "title": "PyBrickTest Catalog",
            "version": "0.1.0",
            "description": "Microservice py_brick_test — test_item entity CRUD (rename on clone)",
        },
        "server_url": "http://localhost:3020",
        "tags": [
            {"name": "test_items", "description": "Example entity — replace with your domain entities"},
        ],
        "entities": BOILERPLATE_ENTITY_DECLS,
        "rpc": [],
    })
