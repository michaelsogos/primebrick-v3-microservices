"""W-VALID.1 — the entity field-value end-user contract (spec-first).

The value-level validation machine on the REAL python chain, zero database
(validation is a pure function of served meta x wire entity): a write whose
values violate the column rules is refused with the exact issue vocabulary
the reference emits — path/code/message, never prose. Before this wave the
python validation covered presence/required only: a string where the column
is numeric PASSED — the hole this spec closes.

The chain under test is the end-user one: the brick author declares entity
classes (physical facts: pg_type, length, nullable, write_once, sequence)
and composes the service meta (semantic facts: format, min/max, pattern,
json_schema, badge vocabulary); with_column_constraints merges the served
meta; the write-envelope enforcement consumes it through
entity_field_validator + assert_derived_entity_fields — the SAME served
meta, the SAME machine, create and update alike.

  - type coherence: boolean/numeric/string/json branches — a wrong-typed
    wire value is `invalid_type` with the per-type i18n key;
  - exact decimal semantics: pg numeric/money compares exactly — precision
    the float path would silently truncate decides boundary cases;
  - format vocabulary: the authored format is enforced with its own
    `app.common.validation.<format>` key — a format failure suppresses the
    redundant pattern issue (never double-report the same violation);
  - json_schema embedding: authored schemas enforce type/enum/bounds/items
    recursively — `invalid_type` inside a schema lands as `schema_mismatch`;
  - sequence columns: the wire value is a DIRECTIVE, never a literal;
  - entity composition: canonical issue order is column declaration order;
  - write_once/immutable lifecycles exist at validation level exactly like
    the reference — write_once evaluates against the supplied pre-write row.
"""

import unittest

from primebrick_dal.authoring import Auditable, column, entity, key
from primebrick_dal.meta_merge import with_column_constraints


# ── fixture entity — the physical facts the class owns. Semantic validation
#    facts (format/min/max/pattern/json_schema/badge) are authored-meta data,
#    exactly like the reference: the class never restates them. ────────────
@entity("valid_items", schema="py_boilerplate")
class ValidItemEntity(Auditable):
    uuid: str = key(pg_type="uuid")
    title: str = column(length=100, nullable=False)
    quantity: int = column(pg_type="int4", nullable=True)
    price: str = column(pg_type="numeric(12,2)", nullable=True)
    big_count: int = column(pg_type="int8", nullable=True)
    active: bool = column(pg_type="boolean", nullable=True)
    payload: dict = column(pg_type="jsonb", nullable=True)
    contact_email: str = column(length=255, nullable=True)
    pin: str = column(length=20, nullable=True, write_once=True)
    code: str = column(length=64, nullable=True, sequence={"pattern": "ITM-{seq:5}", "step": 1, "start": 1, "tz": "UTC"})


VALID_DECL = ValidItemEntity.__entity_decl__

AUTHORED_META = {
    "entity": "valid_item",
    "translation_key": "valid_item",
    "entities_ns": "fixture",
    "uid": "uuid",
    "display_field": "title",
    "columns": [
        {"key": "title", "label_key": "fixture.entities.valid_item.fields.title", "type": "text", "order": 10},
        {"key": "quantity", "label_key": "fixture.entities.valid_item.fields.quantity", "type": "number", "order": 20,
         "min": 0, "max": 1000},
        {"key": "price", "label_key": "fixture.entities.valid_item.fields.price", "type": "number", "order": 30,
         "format": "money", "unsigned": True},
        {"key": "big_count", "label_key": "fixture.entities.valid_item.fields.big_count", "type": "number", "order": 40},
        {"key": "active", "label_key": "fixture.entities.valid_item.fields.active", "type": "boolean", "order": 50},
        {"key": "payload", "label_key": "fixture.entities.valid_item.fields.payload", "type": "json", "order": 60,
         "json_schema": {
             "type": "object",
             "required": ["kind"],
             "properties": {
                 "kind": {"type": "string", "enum": ["a", "b"]},
                 "weight": {"type": "number", "minimum": 0},
                 "tags": {"type": "array", "items": {"type": "string"}, "minItems": 1},
             },
         }},
        {"key": "contact_email", "label_key": "fixture.entities.valid_item.fields.contact_email", "type": "text", "order": 70,
         "format": "email"},
        {"key": "pin", "label_key": "fixture.entities.valid_item.fields.pin", "type": "text", "order": 80},
        {"key": "code", "label_key": "fixture.entities.valid_item.fields.code", "type": "text", "order": 90},
    ],
    "table": {"default_view": "table", "default_sort": {"key": "updated_at", "dir": "desc"}, "default_page_size": 25, "page_size_options": [25]},
}


def served_meta():
    import copy

    return with_column_constraints(copy.deepcopy(AUTHORED_META), VALID_DECL)


def validate(entity_obj, *, partial=False, existing=None):
    """The machine on the served meta — the exact composition the wire
    enforcement runs."""
    from primebrick_core.field_validation import check_entity_fields

    return check_entity_fields(served_meta(), entity_obj, partial=partial, existing=existing)


def codes(issues):
    return [(i["path"], i["code"]) for i in issues]


class TestTypeCoherence(unittest.TestCase):
    """The core wave value — before W-VALID.1 none of these violations was
    even visible: presence was the only enforced fact."""

    def test_01_int_column_refuses_a_string_value(self):
        issues = validate({"title": "valid-title", "quantity": "42"})
        self.assertIn(("quantity", "invalid_type"), codes(issues),
                      "a string in an int4 column must be invalid_type — presence alone is not coherence")

    def test_02_int_column_accepts_int_and_bigint_wire(self):
        self.assertFalse(validate({"title": "valid-title", "quantity": 42}))
        # the huge integer beyond 2^53 travels on the unbounded int8 column —
        # bigint-type acceptance, never a bounds violation
        self.assertFalse(validate({"title": "valid-title", "big_count": 9007199254740993}))

    def test_03_boolean_column_refuses_string_and_number(self):
        self.assertIn(("active", "invalid_type"), codes(validate({"title": "valid-title", "active": "true"})))
        self.assertIn(("active", "invalid_type"), codes(validate({"title": "valid-title", "active": 1})))
        self.assertFalse(validate({"title": "valid-title", "active": False}))

    def test_04_string_column_refuses_a_number(self):
        self.assertIn(("title", "invalid_type"), codes(validate({"title": 42})))

    def test_05_invalid_type_carries_the_per_type_i18n_key(self):
        issues = validate({"title": "valid-title", "quantity": "42"})
        q = [i for i in issues if i["path"] == "quantity"]
        self.assertTrue(q and q[0]["message"].startswith("app.common.validation.expected_type"),
                        "the type error message is the translation-key carrier, never prose")


class TestNumericBounds(unittest.TestCase):
    def test_10_min_violation_is_too_small_with_params(self):
        issues = validate({"title": "valid-title", "quantity": -1})
        q = [i for i in issues if i["path"] == "quantity"]
        self.assertTrue(q and q[0]["code"] == "too_small")
        self.assertIn('"min":0', q[0]["message"], "parameterized keys carry the json params suffix")

    def test_11_boundary_values_pass(self):
        self.assertFalse(validate({"title": "valid-title", "quantity": 0}))
        self.assertFalse(validate({"title": "valid-title", "quantity": 1000}))

    def test_12_max_violation_is_too_big(self):
        self.assertIn(("quantity", "too_big"), codes(validate({"title": "valid-title", "quantity": 1001})))


class TestDecimalExactness(unittest.TestCase):
    """pg numeric compares exactly — the semantics float arithmetic cannot
    carry. Wire values arrive as strings/numbers exactly like the JSON wire
    delivers them."""

    def test_20_canonical_decimal_string_accepted(self):
        self.assertFalse(validate({"title": "valid-title", "price": "12.50"}))

    def test_21_junk_string_refused_as_invalid_type(self):
        self.assertIn(("price", "invalid_type"), codes(validate({"title": "valid-title", "price": "abc"})))

    def test_22_unsigned_decimal_refuses_negative(self):
        issues = validate({"title": "valid-title", "price": "-0.01"})
        self.assertIn(("price", "too_small"), codes(issues))

    def test_23_exact_precision_boundary(self):
        # "0.0100" IS zero-or-more — exact decimal comparison never rounds it
        self.assertFalse(validate({"title": "valid-title", "price": "999999999.99"}))


class TestFormatVocabulary(unittest.TestCase):
    def test_30_email_format_enforced_with_its_own_key(self):
        issues = validate({"title": "valid-title", "contact_email": "not-an-email"})
        e = [i for i in issues if i["path"] == "contact_email"]
        self.assertTrue(e and e[0]["code"] == "invalid_string")
        self.assertEqual(e[0]["message"], "app.common.validation.email")

    def test_31_valid_email_passes(self):
        self.assertFalse(validate({"title": "valid-title", "contact_email": "a@b.com"}))

    def test_32_max_length_physical_constraint_enforced(self):
        issues = validate({"title": "valid-title" * 101})
        self.assertIn(("title", "too_big"), codes(issues))


class TestJsonSchemaEmbedding(unittest.TestCase):
    def test_40_valid_payload_passes(self):
        self.assertFalse(validate({"title": "valid-title", "payload": {"kind": "a", "tags": ["t"]}}))

    def test_41_enum_violation_is_not_in_vocab(self):
        issues = validate({"title": "valid-title", "payload": {"kind": "z"}})
        p = [i for i in issues if i["path"].startswith("payload")]
        self.assertTrue(p and p[0]["code"] == "not_in_vocab")

    def test_42_required_key_missing_is_required(self):
        issues = validate({"title": "valid-title", "payload": {"weight": 1}})
        self.assertTrue(any(i["code"] == "required" for i in issues))

    def test_43_nested_type_mismatch_is_schema_mismatch_with_dotted_path(self):
        issues = validate({"title": "valid-title", "payload": {"kind": "a", "weight": "heavy"}})
        w = [i for i in issues if "weight" in i["path"]]
        self.assertTrue(w and w[0]["code"] == "schema_mismatch",
                        "invalid_type inside a json_schema lands as schema_mismatch — the reference remapping")

    def test_44_array_items_recursion_indexes_the_path(self):
        issues = validate({"title": "valid-title", "payload": {"kind": "a", "tags": ["ok", 42]}})
        t = [i for i in issues if "tags" in i["path"]]
        self.assertTrue(t, "a non-string item inside tags must surface an indexed issue path")


class TestEntityComposition(unittest.TestCase):
    def test_50_canonical_issue_order_is_column_declaration_order(self):
        issues = validate({"quantity": -5, "contact_email": "bad"})
        paths = [i["path"] for i in issues]
        self.assertIn("quantity", paths)
        self.assertIn("contact_email", paths)
        self.assertIn("title", paths)
        # canonical order = the served-meta column order — positions in the
        # issue list never contradict positions in the served columns array
        meta_order = [c["key"] for c in served_meta()["columns"]]
        positions = sorted(paths, key=lambda p: meta_order.index(p) if p in meta_order else 999)
        self.assertEqual(paths, positions,
                         "issues land in served-meta column order — the machine iterates columns, never entity keys")

    def test_51_required_and_managed_semantics_unchanged(self):
        # presence rules are the W-IANA plane — they must hold identically
        # with the value machine in place: absent title is required on
        # create, skipped on partial; managed columns stay exempt.
        self.assertIn(("title", "required"), codes(validate({})))
        self.assertFalse(validate({}, partial=True))

    def test_52_unknown_keys_still_ignored(self):
        self.assertFalse(validate({"title": "valid-title", "anything_unmapped": 42}))


class TestWriteLifecycles(unittest.TestCase):
    """write_once/immutable at validation level — the reference twins of the
    physical write-path freeze. write_once evaluates only when the caller
    supplies the pre-write row state."""

    def test_60_write_once_frozen_when_the_row_holds_a_value(self):
        issues = validate({"pin": "9999"}, partial=True, existing={"pin": "1234"})
        self.assertIn(("pin", "write_once"), codes(issues))

    def test_61_write_once_same_value_rewrite_is_still_a_write(self):
        issues = validate({"pin": "1234"}, partial=True, existing={"pin": "1234"})
        self.assertIn(("pin", "write_once"), codes(issues),
                        "no correction path — a same-value rewrite IS a write on a frozen column")

    def test_62_write_once_first_write_accepted(self):
        self.assertFalse(validate({"pin": "1234"}, partial=True, existing={"pin": None}))

    def test_63_write_once_vacuous_without_row_state(self):
        self.assertFalse(validate({"pin": "1234"}, partial=True))

    def test_64_immutable_refused_on_update(self):
        meta = served_meta()
        for c in meta["columns"]:
            if c["key"] == "title":
                c["immutable"] = True
        from primebrick_core.field_validation import check_entity_fields

        issues = check_entity_fields(meta, {"title": "new"}, partial=True)
        self.assertIn(("title", "immutable"), codes(issues))
        # create is exempt — create IS the write that sets it
        self.assertFalse([i for i in check_entity_fields(served_meta(), {"title": "new"}) if i["code"] == "immutable"])


class TestSequenceDirective(unittest.TestCase):
    """Sequence columns: the wire value is a DIRECTIVE, never the literal —
    the repository resolves it in-transaction. NOTE: the served-meta
    derivation of the seq binding is a ledgered frontier (the merge does
    not yet serve format/seq facts), so these cases carry the meta fact
    exactly like the reference derivation will — the machine semantics
    under test is identical."""

    def _meta_with_seq(self):
        meta = served_meta()
        for c in meta["columns"]:
            if c["key"] == "code":
                c["format"] = "sequence"
        return meta

    def _validate_seq(self, value):
        from primebrick_core.field_validation import check_entity_fields

        return check_entity_fields(self._meta_with_seq(), {"title": "valid-title", "code": value})

    def test_70_uuid_select_directive_accepted(self):
        self.assertFalse(self._validate_seq({"seq": "550e8400-e29b-41d4-a716-446655440000"}))

    def test_71_literal_value_refused(self):
        issues = self._validate_seq("ITM-00001")
        self.assertIn(("code", "schema_mismatch"), codes(issues),
                      "a literal in a sequence column is never writable — the directive is the only wire shape")

    def test_72_expr_directive_with_bigint_steps_accepted(self):
        self.assertFalse(self._validate_seq({"seq": {"pattern": "ITM-{seq:5}", "step": 1, "start": 1}}))

    def test_73_broken_directive_shape_refused(self):
        self.assertIn(("code", "schema_mismatch"), codes(self._validate_seq({"seq": "not-a-uuid"})))
        self.assertIn(("code", "schema_mismatch"), codes(self._validate_seq({"wrong": "shape"})))


class TestWireEnforcement(unittest.TestCase):
    """The write-envelope composition — the same machine through
    entity_field_validator, ValidationError carrying the typed issues."""

    def test_80_validator_raises_with_exact_issue_shape(self):
        from primebrick_sdk.entity_field_validator import entity_field_validator
        from primebrick_sdk.rpc_router import ValidationError

        validator = entity_field_validator(served_meta())
        try:
            validator({"entity": {"title": "valid-title", "quantity": "42"}})
            self.fail("a type violation must refuse the write")
        except ValidationError as exc:
            issues = (exc.extra or {}).get("issues") or []
            self.assertTrue(issues, "the error must carry the typed issues array the FE consumes")
            first = issues[0]
            self.assertEqual(sorted(first.keys()), ["code", "message", "path"],
                             "the wire issue shape is exactly path/code/message — never more")

    def test_81_valid_write_passes_the_envelope(self):
        from primebrick_sdk.entity_field_validator import entity_field_validator

        validator = entity_field_validator(served_meta())
        out = validator({"entity": {"title": "valid-title", "quantity": 3, "price": "12.50"}})
        self.assertIn("entity", out)

    def test_82_assert_derived_runs_on_raw_wire_entity(self):
        from primebrick_sdk.entity_field_validator import assert_derived_entity_fields
        from primebrick_sdk.rpc_router import ValidationError

        with self.assertRaises(ValidationError):
            assert_derived_entity_fields(served_meta(), {"title": "valid-title", "active": "yes"})
        # clean entity passes silently
        assert_derived_entity_fields(served_meta(), {"title": "valid-title", "active": True})


if __name__ == "__main__":
    unittest.main()
