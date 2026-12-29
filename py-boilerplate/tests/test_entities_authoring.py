"""Entities-authoring migration spec — the brick declares entities as
DECORATED CLASSES, never hand-written EntityDecl inventories.

This is the doctrinal pin of the DX-parity repair: the py_boilerplate is the
clone-source every external brick author copies, so its declaration form IS
the taught developer experience. The TS reference declares entity classes
through decorators; python declares them through `@entity` + `column()` +
mixins — one decorated class, the canonical EntityDecl DERIVED at
class-definition time.

Migration purity criterion: the derived decl must be byte-identical in every
fact to the hand-written inventory it replaces — column order, pg types,
lengths, nullability, uniqueness, defaults, domain composition. Behavior is
frozen; only the declaration form changes.
"""

import inspect
import unittest

from primebrick_dal.entity import EntityDecl


class TestAuthoringForm(unittest.TestCase):
    """The declaration form itself — the doctrinal pin."""

    def test_entities_module_has_no_handwritten_decl_constructor(self):
        """entities.py never calls EntityDecl(...) directly — the decl is
        derived from the decorated class, always."""
        import py_boilerplate.entities as mod
        src = inspect.getsource(mod)
        self.assertNotIn(
            "EntityDecl(",
            src,
            "entities.py still hand-writes an EntityDecl inventory — the forbidden form",
        )

    def test_entities_are_decorated_classes(self):
        from py_boilerplate.entities import ConfigEntryEntity, TestItemEntity
        for cls in (TestItemEntity, ConfigEntryEntity):
            self.assertTrue(inspect.isclass(cls), f"{cls} is not a class")
            self.assertTrue(
                hasattr(cls, "__entity_decl__"),
                f"{cls.__name__} carries no derived __entity_decl__ — the @entity decorator is missing",
            )
            self.assertIsInstance(cls.__entity_decl__, EntityDecl)


class TestDerivedDeclByteParity(unittest.TestCase):
    """The derived decl reproduces the manual inventory fact-for-fact — the
    migration is a pure refactoring, behavior frozen byte-level."""

    def _cols(self, decl):
        return list(decl.columns)

    def test_test_item_column_order_and_facts(self):
        from py_boilerplate.entities import TestItemEntity
        decl = TestItemEntity.__entity_decl__
        self.assertEqual(decl.entity_class, "TestItemEntity")
        self.assertEqual(decl.table, "test_items")
        self.assertEqual(decl.schema, "py_boilerplate")
        self.assertEqual(
            [c.name for c in self._cols(decl)],
            # W-DERIV.1 intentional evolution (disclosed): the inventory gains
            # anonymized_at — the FLE privacy-erasure marker auto-derived for
            # every secured-carrying entity (piece 7.5, reference insertion
            # order: appended at the end, additive like the TS migrations).
            # W-FLE.5 intentional evolution (disclosed): secret_code joins the
            # inventory — the HOT query-plane counterpart of secret_note,
            # declared in the class before the auto-derived marker (domain
            # declaration order preserved, the marker stays terminal).
            # W-RSN.1 intentional evolution (disclosed): deleted_at_reason
            # joins the inventory — the @ReasonOf demonstration binding,
            # declared after the FLE pair, before the terminal marker.
            # W-WMODE.1 intentional evolution (disclosed): external_ref
            # (write-once) and pin_code (write-only) join the inventory — the
            # write-modes demonstration pair, declared after the reason
            # binding, before the terminal marker.
            # W-REFJOIN intentional evolution (disclosed): customer_uuid
            # joins the inventory — the @Ref demonstration column, declared
            # after the write-modes pair, before the terminal marker.
            # W-IANA intentional evolution (disclosed): starts_at/starts_at_tz
            # join the inventory — the datetime/IANA pair atomicity
            # demonstration, declared after the ref column, before the
            # terminal marker.
            # W-SEQDER.1 intentional evolution (disclosed): doc_number joins
            # the inventory — the @SequenceField demonstration binding,
            # declared after the iana pair, before the terminal marker.
            ["created_at", "created_by", "updated_at", "updated_by", "version",
             "deleted_at", "deleted_by", "uuid", "name", "note", "enabled", "secret_note",
             "secret_code", "deleted_at_reason", "external_ref", "pin_code", "customer_uuid",
             "starts_at", "starts_at_tz", "doc_number", "anonymized_at"],
        )
        by = {c.name: c for c in self._cols(decl)}
        # audit pins — stamped by the write path, never domain input
        self.assertEqual(by["created_at"].pg_type, "timestamptz")
        self.assertEqual(by["created_at"].audit, "created_at")
        self.assertFalse(by["created_at"].nullable)
        self.assertEqual(by["version"].pg_type, "int4")
        self.assertEqual(by["version"].audit, "version")
        # deletable — nullable by construction
        self.assertEqual(by["deleted_at"].deletable, "deleted_at")
        self.assertTrue(by["deleted_at"].nullable)
        # the key — uuid-keyed, no surrogate id
        self.assertEqual(by["uuid"].pg_type, "uuid")
        self.assertTrue(by["uuid"].key)
        self.assertFalse(by["uuid"].nullable)
        # domain facts
        self.assertEqual(by["name"].pg_type, "varchar")
        self.assertEqual(by["name"].length, 120)
        self.assertTrue(by["name"].unique)
        self.assertFalse(by["name"].nullable)
        self.assertEqual(by["note"].pg_type, "text")
        self.assertTrue(by["note"].nullable)
        self.assertEqual(by["enabled"].pg_type, "boolean")
        self.assertFalse(by["enabled"].nullable)
        self.assertEqual(by["enabled"].default_sql, "true")
        # the FLE demonstration field (W-FLE.3, user-ratified option A): cold
        # secured — ciphertext-only in the _pii extension, never query power.
        self.assertEqual(by["secret_note"].pg_type, "text")
        self.assertTrue(by["secret_note"].nullable)
        self.assertTrue(by["secret_note"].field_secured)
        self.assertFalse(by["secret_note"].secured_hot)
        # the HOT query-plane demonstration field (W-FLE.5): same ciphertext
        # physics as its cold sibling — the hot fact is the ONLY difference,
        # and it is a declaration fact, never a physical shape
        self.assertEqual(by["secret_code"].pg_type, "text")
        self.assertTrue(by["secret_code"].nullable)
        self.assertTrue(by["secret_code"].field_secured)
        self.assertTrue(by["secret_code"].secured_hot)
        # the auto-derived erasure marker (W-DERIV.1) — system-owned,
        # write-once, nullable: null means never erased
        self.assertEqual(by["anonymized_at"].pg_type, "timestamptz")
        self.assertTrue(by["anonymized_at"].nullable)
        self.assertTrue(by["anonymized_at"].write_once)
        self.assertEqual(by["anonymized_at"].js_type, "instant")
        # the write-modes demonstration pair (W-WMODE.1) — external_ref
        # write-once (assignable once, frozen after first set), pin_code
        # write-only (physically written, never echoed/projected)
        self.assertEqual(by["external_ref"].pg_type, "varchar")
        self.assertEqual(by["external_ref"].length, 120)
        self.assertTrue(by["external_ref"].nullable)
        self.assertEqual(by["external_ref"].write_mode, "once")
        self.assertTrue(by["external_ref"].write_once)
        self.assertEqual(by["pin_code"].pg_type, "text")
        self.assertTrue(by["pin_code"].nullable)
        self.assertEqual(by["pin_code"].write_mode, "only")
        self.assertFalse(by["pin_code"].write_once)
        # the @Ref demonstration column (W-REFJOIN) — physically a plain
        # nullable uuid; the ref_entity fact is the join declaration: every
        # composed read projects customer_uuid_name off the target's display
        # template, never a stored copy.
        self.assertEqual(by["customer_uuid"].pg_type, "uuid")
        self.assertTrue(by["customer_uuid"].nullable)
        self.assertEqual(by["customer_uuid"].ref_entity, "test_customer")

    def test_test_item_domain_composition(self):
        from py_boilerplate.entities import TestItemEntity
        decl = TestItemEntity.__entity_decl__
        self.assertEqual(
            [c.name for c in decl.domain_columns],
            # W-RSN.1: deleted_at_reason joins the writable domain — write-once
            # by auto-derivation (the reference entity-decorators.ts:1509 pin:
            # settable while empty, frozen once set — the auto-null on restore
            # re-empties it, so the lifecycle stays coherent across transitions).
            # W-SEQDER.1: doc_number joins the writable domain — the write
            # path carries its directive (never a raw literal) to the
            # transaction-time allocation.
            ["name", "note", "enabled", "secret_note", "secret_code", "deleted_at_reason",
             "external_ref", "pin_code", "customer_uuid", "starts_at", "starts_at_tz",
             "doc_number"],
        )

    def test_config_entry_column_order_and_facts(self):
        from py_boilerplate.entities import ConfigEntryEntity
        decl = ConfigEntryEntity.__entity_decl__
        self.assertEqual(decl.entity_class, "ConfigEntryEntity")
        self.assertEqual(decl.table, "config_entries")
        self.assertEqual(decl.schema, "py_boilerplate")
        self.assertEqual(
            [c.name for c in self._cols(decl)],
            ["created_at", "created_by", "updated_at", "updated_by", "version",
             "deleted_at", "deleted_by", "uuid", "key", "value", "type",
             "type_config", "label_key", "description_key", "reserved", "group_key"],
        )
        by = {c.name: c for c in self._cols(decl)}
        self.assertEqual(by["key"].length, 100)
        self.assertTrue(by["key"].unique)
        self.assertFalse(by["key"].nullable)
        self.assertEqual(by["type"].length, 50)
        self.assertEqual(by["type"].default_sql, "'string'")
        self.assertTrue(by["value"].nullable)
        self.assertEqual(by["type_config"].pg_type, "text")
        self.assertEqual(by["label_key"].length, 100)
        self.assertTrue(by["label_key"].nullable)
        self.assertEqual(by["reserved"].pg_type, "boolean")
        self.assertEqual(by["reserved"].default_sql, "false")
        self.assertTrue(by["group_key"].nullable)

    def test_config_entry_domain_composition(self):
        from py_boilerplate.entities import ConfigEntryEntity
        decl = ConfigEntryEntity.__entity_decl__
        self.assertEqual(
            [c.name for c in decl.domain_columns],
            ["key", "value", "type", "type_config", "label_key", "description_key",
             "reserved", "group_key"],
        )

    def test_module_exports_stay_compatible(self):
        """TEST_ITEM_DECL / CONFIG_ENTRY_DECL / ENTITY_REGISTRY keep existing —
        consumers never rewire; the objects ARE the derived decls.
        W-REFJOIN intentional evolution (disclosed): TEST_CUSTOMER_DECL joins
        the module surface — the ref-display target demonstration entity."""
        from py_boilerplate.entities import (
            CONFIG_ENTRY_DECL,
            ENTITY_REGISTRY,
            TEST_CUSTOMER_DECL,
            TEST_ITEM_DECL,
            ConfigEntryEntity,
            TestCustomerEntity,
            TestItemEntity,
        )
        self.assertIs(TEST_ITEM_DECL, TestItemEntity.__entity_decl__)
        self.assertIs(CONFIG_ENTRY_DECL, ConfigEntryEntity.__entity_decl__)
        self.assertIs(TEST_CUSTOMER_DECL, TestCustomerEntity.__entity_decl__)
        self.assertEqual(ENTITY_REGISTRY, [TEST_ITEM_DECL, TEST_CUSTOMER_DECL, CONFIG_ENTRY_DECL])


if __name__ == "__main__":
    unittest.main()
