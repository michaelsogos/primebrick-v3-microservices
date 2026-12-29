"""Served meta for `test_item` — mirror of the TS py_boilerplate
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
    return f"py_boilerplate.entities.test_item.fields.{column}"


TEST_ITEM_META = with_column_constraints(
    {
        "entity": "test_item",
        "translation_key": "test_item",
        "entities_ns": "py_boilerplate",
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
            # external_ref — write-once demonstration (W-WMODE.1): declared like
            # any readable column; the merge injects the derived write_once fact
            # so the FE knows the field freezes after first set.
            {"key": "external_ref", "label_key": _f("external_ref"), "type": "text", "order": 60},
            # pin_code — write-only demonstration: never displayed anywhere (the
            # service never returns it — list visibility is moot by physics, not
            # by configuration); the write_only served fact tells the FE the
            # field is write-never-read, form-only by lifecycle.
            {"key": "pin_code", "label_key": _f("pin_code"), "type": "text", "order": 70, "default_visible": False},
            # customer_uuid — the @Ref demonstration (W-REFJOIN): declared as a
            # ref-typed column exactly like the reference fixture meta. The
            # wire rows carry customer_uuid_name alongside the raw uuid — the
            # target's display template rendered at read time.
            {"key": "customer_uuid", "label_key": _f("customer_uuid"), "type": "ref", "order": 80},
            # starts_at / starts_at_tz — the @IanaOf pair demonstration (W-IANA):
            # the pair travels together or not at all. The datetime_iana_toggle
            # served fact is NEVER authored here — it derives on starts_at from
            # the class binding (iana_of on the zone column); authoring it would
            # be drift refused at boot.
            {"key": "starts_at", "label_key": _f("starts_at"), "type": "datetime", "order": 90},
            {"key": "starts_at_tz", "label_key": _f("starts_at_tz"), "type": "text", "order": 100},
            # doc_number — the @SequenceField demonstration (W-SEQDER.1): declared
            # like any readable column. The merge injects the derived facts —
            # format:"sequence", system_generated, seq.uuid/seq.name — never
            # authored here (authoring them is a boot-refused construction error,
            # column-constraints.ts:683-704). The FE reads the facts and renders
            # the field disabled with the next-number ghost preview; the write
            # transaction allocates on omission.
            {"key": "doc_number", "label_key": _f("doc_number"), "type": "text", "order": 110},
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
