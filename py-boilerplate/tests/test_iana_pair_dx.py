"""W-IANA — the datetime/IANA pair-atomicity end-user contract (spec-first).

The oracle surface `iana-pair-validation` byte-exact on the REAL python
machinery, zero database (validation is a pure function of served meta x
wire entity — exactly like the reference fixture):

  - the instant+zone pair is ONE logical field: a write carrying exactly
    ONE of the two columns is malformed, on create and update alike;
  - presence is KEY-presence, never value-nullness: both-null coherent,
    instant-with-explicit-null-zone coherent, one-key-absent never;
  - the issue lands on the MISSING partner — the writer learns what to
    add, never what to remove;
  - the served meta derives `datetime_iana_toggle` on the INSTANT column
    from the class binding (`iana_of` authored on the zone column) —
    hand-authoring the toggle is drift, refused at construction;
  - the write-envelope enforcement is wired by default AND can never be
    bypassed by a hand schema (assert-derived always runs on the raw wire
    entity when both meta and schema are declared).

Mirror of the reference enforcement stack: core level `check_entity_fields`
(primebrick_core) + http level `entity_field_validator` (primebrick_sdk),
both consuming the SAME served meta derived through with_column_constraints.
"""

import unittest

from primebrick_dal.authoring import Auditable, column, entity, key
from primebrick_dal.meta_merge import with_column_constraints


# ── fixture entity — the appointments mirror of the oracle fixture: starts_at
#    the instant, starts_at_tz its IANA zone partner (iana_of binding), both
#    nullable so every coherence shape is expressible. ─────────────────────
@entity("iana_appointments", schema="py_boilerplate")
class IanaAppointmentEntity(Auditable):
    uuid: str = key(pg_type="uuid")
    title: str = column(length=255, nullable=False)
    starts_at: str | None = column(pg_type="timestamptz", nullable=True)
    starts_at_tz: str | None = column(pg_type="text", nullable=True, iana_of="starts_at")


IANA_DECL = IanaAppointmentEntity.__entity_decl__

AUTHORED_META = {
    "entity": "iana_appointment",
    "translation_key": "iana_appointment",
    "entities_ns": "fixture",
    "uid": "uuid",
    "display_field": "title",
    "columns": [
        {"key": "title", "label_key": "fixture.entities.iana_appointment.fields.title", "type": "text", "order": 10},
        {"key": "starts_at", "label_key": "fixture.entities.iana_appointment.fields.starts_at", "type": "datetime", "order": 20},
        {"key": "starts_at_tz", "label_key": "fixture.entities.iana_appointment.fields.starts_at_tz", "type": "text", "order": 30},
    ],
    "table": {"default_view": "table", "default_sort": {"key": "updated_at", "dir": "desc"}, "default_page_size": 25, "page_size_options": [25]},
}


def served_meta():
    import copy

    return with_column_constraints(copy.deepcopy(AUTHORED_META), IANA_DECL)


INSTANT = "2026-03-15T10:00:00.000Z"


class TestServedMetaDerivation(unittest.TestCase):
    def test_01_instant_column_carries_the_toggle(self):
        """The pairing fact is a class fact served on the INSTANT column —
        derived, never authored: datetime_iana_toggle.record_iana_field names
        the zone partner."""
        meta = served_meta()
        by_key = {c["key"]: c for c in meta["columns"]}
        toggle = by_key["starts_at"].get("datetime_iana_toggle")
        self.assertIsNotNone(toggle, "the instant column must serve datetime_iana_toggle — derived from the class binding")
        self.assertEqual(toggle.get("record_iana_field"), "starts_at_tz")

    def test_02_zone_column_carries_no_toggle(self):
        """The zone column never serves the toggle itself — the fact lives
        only on the instant column (the reference inversion)."""
        meta = served_meta()
        by_key = {c["key"]: c for c in meta["columns"]}
        self.assertNotIn("datetime_iana_toggle", by_key["starts_at_tz"])

    def test_03_hand_authored_toggle_is_drift_refused(self):
        """Authoring datetime_iana_toggle by hand is drift — the class owns
        the binding; construction must refuse, never silently merge."""
        import copy

        drifted = copy.deepcopy(AUTHORED_META)
        drifted["columns"][1]["datetime_iana_toggle"] = {"record_iana_field": "starts_at_tz"}
        with self.assertRaises(Exception) as ctx:
            with_column_constraints(drifted, IANA_DECL)
        self.assertIn("datetime_iana_toggle", str(ctx.exception))


class TestCorePairAtomicity(unittest.TestCase):
    """check_entity_fields — the core predicate level, mirror of
    checkEntityFields (primebrick-v3-core field-validation.ts:846-865)."""

    def _issues(self, entity, partial=False):
        from primebrick_core.field_validation import check_entity_fields

        return check_entity_fields(served_meta(), entity, partial=partial)

    def test_04_create_complete_pair_accepted(self):
        issues = self._issues({"title": "valid-title", "starts_at": INSTANT, "starts_at_tz": "Europe/Rome"})
        self.assertEqual(issues, [])

    def test_05_create_instant_alone_refused_on_zone(self):
        issues = self._issues({"title": "valid-title", "starts_at": INSTANT})
        self.assertEqual(
            [(i["path"], i["code"], i["message"]) for i in issues],
            [("starts_at_tz", "incomplete_pair", "app.common.validation.incomplete_pair")],
        )

    def test_06_create_zone_alone_refused_on_instant(self):
        issues = self._issues({"title": "valid-title", "starts_at_tz": "Europe/Rome"})
        self.assertEqual(
            [(i["path"], i["code"], i["message"]) for i in issues],
            [("starts_at", "incomplete_pair", "app.common.validation.incomplete_pair")],
        )

    def test_07_create_neither_present_coherent(self):
        self.assertEqual(self._issues({"title": "valid-title"}), [])

    def test_08_create_both_null_coherent(self):
        """Both-null is a coherent write — key presence, never value."""
        self.assertEqual(self._issues({"title": "valid-title", "starts_at": None, "starts_at_tz": None}), [])

    def test_09_create_instant_with_null_zone_coherent(self):
        """The explicit null key TRAVELS — presence is the `in` operator:
        instant present + zone key present-as-null is a complete pair."""
        self.assertEqual(self._issues({"title": "valid-title", "starts_at": INSTANT, "starts_at_tz": None}), [])

    def test_10_update_instant_alone_still_refused(self):
        issues = self._issues({"starts_at": INSTANT}, partial=True)
        self.assertEqual(
            [(i["path"], i["code"], i["message"]) for i in issues],
            [("starts_at_tz", "incomplete_pair", "app.common.validation.incomplete_pair")],
        )

    def test_11_update_complete_pair_accepted(self):
        self.assertEqual(self._issues({"starts_at": INSTANT, "starts_at_tz": "Europe/Rome"}, partial=True), [])


class TestHttpEnforcementLevel(unittest.TestCase):
    """entity_field_validator — the write-envelope enforcement, mirror of
    entityFieldValidator (primebrick-v3-sdk): strict envelope, ValidationError
    with the typed issues array, byte-exact throw shape."""

    def _validator(self, partial=False):
        from primebrick_sdk.entity_field_validator import entity_field_validator

        return entity_field_validator(served_meta(), partial=partial)

    def test_12_returned_envelope_on_coherent_write(self):
        result = self._validator()({"entity": {"title": "valid-title", "starts_at": INSTANT, "starts_at_tz": "Europe/Rome"}})
        self.assertEqual(result["entity"]["starts_at_tz"], "Europe/Rome")

    def test_13_throws_validation_error_with_issues(self):
        from primebrick_sdk.rpc_router import ValidationError

        with self.assertRaises(ValidationError) as ctx:
            self._validator()({"entity": {"title": "valid-title", "starts_at": INSTANT}})
        err = ctx.exception
        self.assertEqual(
            str(err),
            "Entity validation failed: starts_at_tz: app.common.validation.incomplete_pair",
        )
        self.assertEqual(err.internal_code, "VALIDATION_ERROR")
        self.assertEqual(
            err.extra["issues"],
            [{"path": "starts_at_tz", "code": "incomplete_pair", "message": "app.common.validation.incomplete_pair"}],
        )

    def test_14_update_level_uses_partial_semantics(self):
        from primebrick_sdk.rpc_router import ValidationError

        with self.assertRaises(ValidationError) as ctx:
            self._validator(partial=True)({"entity": {"starts_at_tz": "Europe/Rome"}})
        self.assertEqual(ctx.exception.extra["issues"][0]["path"], "starts_at")


class TestRouterComposition(unittest.TestCase):
    """The derived invariants are the entity CONTRACT — a hand schema wins
    shape/coercion but NEVER bypasses the derived enforcement (mirror of
    entity-router.ts:887-892)."""

    def test_15_hand_schema_plus_meta_still_enforces_pairs(self):
        """The brick composition shape: entity_body hand schema + meta both
        declared — the pair enforcement must still fire on the raw wire
        entity. This is the composition the python router must wire."""
        from primebrick_sdk.entity_field_validator import assert_derived_entity_fields
        from primebrick_sdk.rpc_router import ValidationError

        # the hand schema passes shape — the derived assert must still bite
        with self.assertRaises(ValidationError):
            assert_derived_entity_fields(served_meta(), {"title": "valid-title", "starts_at": INSTANT})

    def test_16_assert_derived_passes_coherent_writes(self):
        from primebrick_sdk.entity_field_validator import assert_derived_entity_fields

        # no raise — the complete pair travels
        assert_derived_entity_fields(served_meta(), {"title": "valid-title", "starts_at": INSTANT, "starts_at_tz": "Europe/Rome"})


if __name__ == "__main__":
    unittest.main()
