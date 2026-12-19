"""Served meta fragment for `test_item` — mirror of the TS boilerplate
modules/test/test-item.meta.ts. Returned by GET /api/v1/entities/test_item/meta
after the merge machinery derives the audit/soft-delete columns (never
hand-written here). Default sort comes from HERE, never hardcoded in the FE.

One fragment feeds TWO consumers — exactly like the TS testItemMeta: the
entity service composition (search/sort scope derivation) and the route
declaration (the served surface). Importing this module is side-effect free.
"""

_UPDATED_DESC = {"key": "updated_at", "dir": "desc"}


def _f(column):
    return f"boilerplate.entities.test_item.fields.{column}"


TEST_ITEM_META = {
    "entity": "test_item",
    "translation_key": "test_item",
    "entities_ns": "boilerplate",
    "uid": "uuid",
    "display_field": "name",
    "columns": [
        {"key": "name", "label_key": _f("name"), "type": "text", "order": 10},
        {"key": "note", "label_key": _f("note"), "type": "text", "order": 20, "nullable": True},
        {"key": "enabled", "label_key": _f("enabled"), "type": "boolean", "order": 30},
        # updated_at is NOT declared — auto-derived like every other entity:
        # audited + canonical band order, toggleable in the picker.
    ],
    "table": {
        "default_view": "table",
        "default_sort": _UPDATED_DESC,
        "default_page_size": 25,
        "page_size_options": [10, 25, 50],
    },
}
