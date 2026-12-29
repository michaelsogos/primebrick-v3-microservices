"""Served meta for `test_customer` — the ref-display TARGET demonstration
entity (W-REFJOIN). Same composition doctrine as test_item_meta: the
fragment is authored, the merge derives the audit/soft-delete columns.

`display_name` is the composite display template — the fact every @Ref
column pointing at this entity renders its `<col>_name` projection off.
One declaration feeds two planes exactly like the reference: the served
meta (the FE renders record labels from it) AND the ref-join registry (the
route composition feeds it through the register_ref_display sink before
any service build). `display_field` stays the single-token fallback for
the surfaces that cannot carry a template.
"""

from primebrick_dal.meta_merge import with_column_constraints

from .entities import TEST_CUSTOMER_DECL

_UPDATED_DESC = {"key": "updated_at", "dir": "desc"}


def _f(column):
    return f"py_boilerplate.entities.test_customer.fields.{column}"


TEST_CUSTOMER_META = with_column_constraints(
    {
        "entity": "test_customer",
        "translation_key": "test_customer",
        "entities_ns": "py_boilerplate",
        "uid": "uuid",
        "display_field": "ragione_sociale",
        # the composite template — ragione_sociale always present, codice
        # nullable: a null token renders the empty segment ("Rossi SRL ()"),
        # the whole expression is NULL only when EVERY token is NULL.
        "display_name": "${ragione_sociale} (${codice})",
        "columns": [
            {"key": "ragione_sociale", "label_key": _f("ragione_sociale"), "type": "text", "order": 10},
            {"key": "codice", "label_key": _f("codice"), "type": "text", "order": 20},
        ],
        "table": {
            "default_view": "table",
            "default_sort": _UPDATED_DESC,
            "default_page_size": 25,
            "page_size_options": [10, 25, 50],
        },
    },
    TEST_CUSTOMER_DECL,
)
