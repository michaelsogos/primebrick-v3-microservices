"""The py_boilerplate module's nav self-declaration — persisted verbatim into
service_registry.endpoints.nav at registration (merged with the derived
entity leaves first — never the final tree hand-written here).

Mirror of the TS brick nav-declaration.ts doctrine (herald/crm):

  * `part_of === 'system'` => the route prefix is two-segment
    `/system/py_boilerplate` and the access namespace is
    `access.system.py_boilerplate` — the enrollment validator derives both and
    requires the declaration to carry them exactly.
  * Entity nav is DERIVED, never hand-written — `derive_entity_nav` (sdk-py,
    wired inside `create_microservice`) reads the SAME entity declarations
    that serve the routes and emits list+create leaves and routes for every
    standard entity. Derivation is TOTAL (user-ratified 2026-11-27): authored
    leaves are COSMETIC override carriers only — icon/label/order/default
    merge onto the derived leaf by href; they never suppress anything, never
    change a route or a page kind.
  * R5 enrollment rule: exactly one leaf must flag `default: true` —
    GOTO(module) lands there. The derivation never invents defaults, so the
    authored cosmetic leaf is the ONLY honest carrier — exactly like crm's
    customers leaf.

On clone: rename the href/label keys with your module code and point the
default leaf at your own primary entity — the derivation fills in everything
else by construction.
"""

# the primary entity's list href — `/system/py_boilerplate/test_items`. The
# derivation owns id/href/sidebar semantics; this file carries only the
# cosmetics it can never guess.
TEST_ITEMS_LIST_HREF = "/system/py_boilerplate/test_items"

BOILERPLATE_NAV = {
    "route_prefixes": ["/system/py_boilerplate"],
    "access": "access.system.py_boilerplate",
    # The authored tree — the cosmetic leaf override rides the ROOT level:
    # a shared-system module (part_of != code) derives standard placement at
    # the tree root by contract (the owner folder in the launcher projection
    # is already the operational container — two-segment prefix semantics).
    "nav": [
        {
            "id": "test_items",
            "label_key": "py_boilerplate.test_items.nav",
            "href": TEST_ITEMS_LIST_HREF,
            "icon": "package",
            "default": True,
        },
        {
            # The custom-page leaf — the teaching example of a module-owned
            # remote page (W3.3): a vanilla ESM chunk served by the brick
            # itself through module-assets, mounted by the launcher's
            # RemotePageMount. snake_case everywhere (avalon canon).
            "id": "rpc_demo",
            "label_key": "py_boilerplate.nav.rpc_demo",
            "href": "/system/py_boilerplate/rpc_demo",
            "icon": "zap",
            "order": 20,
        },
    ],
    # list + create routes are derived standard surfaces like every other
    # entity. The ONE authored route is the custom page (W3.3): kind "page"
    # with the esm-mount component_url the launcher fetches through the
    # /svc gateway — mirror of avalon's vault/personal declaration.
    "routes": [
        {
            "route": "/system/py_boilerplate/rpc_demo",
            "kind": "page",
            "label_key": "py_boilerplate.nav.rpc_demo",
            "component_url": "/svc/py_boilerplate/api/v1/module-assets/boilerplate-pages.js",
            "component_format": "esm-mount",
        },
    ],
}
