"""Served meta for `test_item` — mirror of the TS boilerplate
modules/test/test-item.meta.ts. Returned by GET /api/v1/entities/test_item/meta
after the merge machinery derives the audit/soft-delete columns (never
hand-written here). Default sort comes from HERE, never hardcoded in the FE.

W-META.1: the fragment is composed at AUTHORING time through
with_column_constraints — the exact mirror of the TS pattern
(`export const xMeta = withColumnConstraints({...}, XEntity)`): the wire meta
is a MERGE — authored UX fragment + entity-class facts. One RESOLVED meta
feeds TWO consumers — exactly like the TS testItemMeta: the entity service
composition (search/sort scope derivation) and the route declaration (the
served surface). Importing this module is side-effect free (the merge is a
pure function of declaration facts).
"""

from primebrick_dal.meta_merge import with_column_constraints

from .entities import TEST_ITEM_DECL

_UPDATED_DESC = {"key": "updated_at", "dir": "desc"}


def _f(column):
    return f"boilerplate.entities.test_item.fields.{column}"


TEST_ITEM_META = with_column_constraints(
    {
        "entity": "test_item",
        "translation_key": "test_item",
        "entities_ns": "boilerplate",
        "uid": "uuid",
        "display_field": "name",
        "columns": [
            {"key": "name", "label_key": _f("name"), "type": "text", "order": 10},
            {"key": "note", "label_key": _f("note"), "type": "text", "order": 20},
            {"key": "enabled", "label_key": _f("enabled"), "type": "boolean", "order": 30},
            # secret_note declared — the reference authoring pattern for cold
            # secured columns (crm customer_consents): label/type/order/visibility
            # authored, the merge injects the class facts (secured/hot) and forces
            # every query flag OFF — ciphertext carries no query power. Never
            # displayed in lists by default: pure record-sheet surface.
            {"key": "secret_note", "label_key": _f("secret_note"), "type": "text", "order": 40, "default_visible": False},
            # secret_code — the HOT counterpart (W-FLE.5): declared exactly like
            # a plain column. The merge injects the class facts (secured/hot) and
            # — because hot — keeps every query flag ON: the RAM query index is
            # the query plane, the column is filterable/sortable/searchable like
            # any plaintext column. The end-user contrast with secret_note IS
            # the doctrine: query power is a declaration, never a data shape.
            {"key": "secret_code", "label_key": _f("secret_code"), "type": "text", "order": 50, "default_visible": False},
            # updated_at is NOT declared — auto-derived like every other entity:
            # audited + canonical band order, toggleable in the picker.
        ],
        "table": {
            "default_view": "table",
            "default_sort": _UPDATED_DESC,
            "default_page_size": 25,
            "page_size_options": [10, 25, 50],
        },
    },
    TEST_ITEM_DECL,
)
