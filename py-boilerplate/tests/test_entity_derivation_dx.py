"""W-DERIV.1 spec — the python declaration plane derives like the reference.

End-user encoding: a python brick author writes entity classes in the
decorated-class form. The TS reference derivation (`getEntityPersistenceMeta`,
entity-decorators.ts) guarantees two things the python plane today does not:

1. PRIVACY-BY-CONSTRUCTION — any entity carrying at least one @FieldSecured
   column gains the system-owned write-once `anonymized_at` column
   automatically (entity-decorators.ts:1799-1820, piece 7.5, Q-mixin-B
   ratified): "Never a mixin you can forget: the illegal state is impossible
   to represent." The erasure operation of the privacy plane writes it once
   (null → timestamp). Python today: no injection — the erasure marker does
   not exist, privacy erasure is physically impossible to represent.

2. BOOT-TIME REFUSAL — illegal declarations throw at class-definition time
   in the reference (41 validation families frozen in the entity-meta-derivation
   golden): the brick never boots a contradictory declaration. Python today:
   whole validation families are absent — e.g. an @IanaOf naming a partner
   that does not exist on the class derives silently into a broken binding.

The measured chain is the REAL production authoring path: `@entity` decorated
classes deriving `__entity_decl__` at class-definition time — the exact object
the brick's executor, sqlgen, migrations and served-meta merge consume.

Expectations mirror the reference byte-contract frozen in the
entity-meta-derivation golden (field-secured/personal-data-autoderive +
the validation families): anonymized_at is timestamptz, nullable, write-once,
jsType-pinned instant — physical in the inventory, never user-writable.
"""

import sys
import unittest
from pathlib import Path

# sibling-checkout source resolution — same pattern as test_boilerplate.py.
_ROOTS = []
_here = Path(__file__).resolve()
for depth in (3, 2):
    try:
        _ROOTS.append((_here.parents[depth] / "primebrick-v3-sdk-py").parent)
    except IndexError:
        pass
_ROOTS.append(Path("/libs"))
for root in _ROOTS:
    for lib, probe in (
        ("primebrick-v3-sdk-py", "primebrick_sdk/create_microservice.py"),
        ("primebrick-v3-dal-py", "primebrick_dal/executor.py"),
        ("primebrick-v3-core-py", "primebrick_core/ext_json.py"),
    ):
        src = root / lib / "src"
        if (src / probe).exists() and str(src) not in sys.path:
            sys.path.insert(0, str(src))

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))


def _make_secured_class():
    """A minimal ad-hoc secured entity in the production authoring form —
    the exact syntax a brick author writes."""
    from uuid import UUID

    from primebrick_dal.authoring import Auditable, column, entity, key

    @entity("probe_secured_items", schema="py_boilerplate")
    class ProbeSecuredEntity(Auditable):
        uuid: UUID = key(pg_type="uuid")
        name: str = column(length=100, nullable=False)
        secret_note: str | None = column(nullable=True, field_secured=True, personal_data=True)

    return ProbeSecuredEntity


def _make_plain_class():
    from uuid import UUID

    from primebrick_dal.authoring import Auditable, column, entity, key

    @entity("probe_plain_items", schema="py_boilerplate")
    class ProbePlainEntity(Auditable):
        uuid: UUID = key(pg_type="uuid")
        name: str = column(length=100, nullable=False)

    return ProbePlainEntity


class TestAnonymizedAtInjection(unittest.TestCase):
    """The privacy-erasure marker is auto-derived — never authored, never
    forgettable."""

    def test_secured_entity_gains_anonymized_at(self):
        decl = _make_secured_class().__entity_decl__
        col = decl.column("anonymized_at")
        self.assertIsNotNone(
            col,
            "anonymized_at is missing from the derived decl — privacy erasure "
            "is physically impossible to represent on a secured entity",
        )

    def test_anonymized_at_facts(self):
        decl = _make_secured_class().__entity_decl__
        col = decl.column("anonymized_at")
        self.assertIsNotNone(col, "anonymized_at missing — injection absent")
        self.assertEqual(col.pg_type, "timestamptz", "anonymized_at storage type — the reference pins timestamptz")
        self.assertTrue(col.nullable, "anonymized_at is nullable — null means never erased")
        self.assertTrue(col.write_once, "anonymized_at is write-once — stamped once, never rewritten")
        self.assertEqual(col.js_type, "instant", "anonymized_at carries the instant jsType pin")

    def test_anonymized_at_never_user_writable(self):
        """System-owned: the erasure operation stamps it through the privileged
        path — domain input never carries it."""
        decl = _make_secured_class().__entity_decl__
        writable_names = [c.name for c in decl.domain_columns]
        self.assertNotIn(
            "anonymized_at",
            writable_names,
            "anonymized_at leaked into the writable domain — users must never stamp erasure markers",
        )

    def test_non_secured_entity_has_no_anonymized_at(self):
        """Control: the injection is secured-conditional — plain entities
        never gain the column."""
        decl = _make_plain_class().__entity_decl__
        self.assertIsNone(
            decl.column("anonymized_at"),
            "anonymized_at appeared on a non-secured entity — the injection must be secured-conditional",
        )

    def test_brick_test_item_gains_anonymized_at(self):
        """The production declaration: test_item carries the field_secured
        secret_note (W-FLE.3) — the derived decl must gain the marker."""
        from py_boilerplate.entities import TestItemEntity
        decl = TestItemEntity.__entity_decl__
        col = decl.column("anonymized_at")
        self.assertIsNotNone(
            col,
            "the production test_item decl lacks anonymized_at — the brick cannot represent privacy erasure",
        )
        self.assertEqual(col.pg_type, "timestamptz")
        self.assertTrue(col.write_once)


class TestBootTimeValidation(unittest.TestCase):
    """Illegal declarations refuse at class-definition time — the brick never
    boots a contradictory declaration. The assertion plane is the refusal
    happening at all (byte-exactness of the message is the tribunal's job,
    frozen in the entity-meta-derivation golden)."""

    def _derive(self, namespace: dict):
        """Execute a class body in the production authoring form and return
        the decorated class — class-definition-time exceptions propagate."""

        from primebrick_dal.authoring import entity

        @entity("probe_invalid", schema="py_boilerplate")
        class ProbeInvalid:
            pass

        return ProbeInvalid

    def test_iana_partner_missing_refuses(self):
        """@IanaOf naming a partner that does not exist on the class — the
        reference refuses: 'names no column on the entity class'."""
        from uuid import UUID

        from primebrick_dal.authoring import Auditable, column, entity, key

        with self.assertRaises(TypeError, msg="iana_of binding a nonexistent partner derived silently"):

            @entity("probe_iana_missing", schema="py_boilerplate")
            class ProbeIanaMissing(Auditable):
                uuid: UUID = key(pg_type="uuid")
                zone: str = column(iana_of="nonexistent")

    def test_sequence_on_non_text_refuses(self):
        """@SequenceField requires text/varchar storage — the reference refuses
        integer storage: sequence counters render zero-padded text."""
        from uuid import UUID

        from primebrick_dal.authoring import Auditable, column, entity, key

        with self.assertRaises(TypeError, msg="sequence on non-text storage derived silently"):

            @entity("probe_seq_int", schema="py_boilerplate")
            class ProbeSeqInt(Auditable):
                uuid: UUID = key(pg_type="uuid")
                num: int = column(sequence={"pattern": "N{seq:6}", "step": 1, "start": 1})

    def test_iana_combined_with_sequence_refuses(self):
        """A column is either sequence-generated or a user-picked zone —
        never both."""
        from datetime import datetime
        from uuid import UUID

        from primebrick_dal.authoring import Auditable, column, entity, key

        with self.assertRaises(TypeError, msg="iana_of+sequence combination derived silently"):

            @entity("probe_iana_seq", schema="py_boilerplate")
            class ProbeIanaSeq(Auditable):
                uuid: UUID = key(pg_type="uuid")
                ts: datetime = column(nullable=False)
                zone: str = column(iana_of="ts", sequence={"pattern": "Z{seq:4}", "step": 1, "start": 1})


if __name__ == "__main__":
    unittest.main()
