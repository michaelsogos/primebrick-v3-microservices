"""W-SEQNOW.1 spec — the sequence-runtime end-user contract, measured before
the implementation exists (RED). The end-user of this plane is the brick
author: declares a sequence-bound column, writes rows, receives governed
auto-numbered codes. Mirror of the reference machinery (core/sequence.ts +
repository.ts sequenceAllocateOn/resolveSeqRows, scoped per the wave ledger).

The contract being measured:

1. OMISSION ALLOCATES — a create omitting the seq-bound field materializes
   the catalog row (`<table>.<field>` deterministic identity) on first use
   and renders the FIRST code from `start` — physically verifiable in both
   catalog tables.
2. INCREMENTS — the second omission renders the next counter step; the
   counter row is NEXT-TO-EMIT (2 after one claim of one).
3. RAW LITERAL REJECTED — a plain string in the seq-bound field refuses
   typed at the repository layer, even bypassing any API predicate.
4. UUID DIRECTIVE SHARES THE SERIES — `{seq: "<uuid>"}` allocates on the
   same counter namespace as the default binding.
5. EXPR DIRECTIVE MATERIALIZES — `{seq:{pattern,step,start,tz}}` creates
   the field-scoped expression sequence (binding_key `…@expr_<hash16>`)
   and honors step/start.
6. BUSINESS DATE RENDERS TOKENS — `at` inside the directive drives date
   tokens AND the counter period_key (`yyyy` for a year-scoped pattern).
7. UPDATE NEVER RE-ALLOCATES — an update omitting the field leaves the
   stored value untouched; no claim is consumed.
8. ATOMICITY — a failing write (not-null violation downstream) rolls the
   counter claim back: the next allocation reuses the range — no holes,
   no burned numbers.
9. BULK CONTIGUOUS — bulk_create omitting the field allocates ONE
   contiguous range mapping row-by-row in order.
10. INDEPENDENT PHYSICAL TRUTH — catalog + counter rows verified by raw
    SQL outside the write path (never trusting the implementation's own
    readback).

Runs against the dev database through the in-process brick boot — the
canonical DX-spec shape. Fixture tables are created by the spec itself
(production-shaped catalog DDL, mirror of patch 20261124144443 as
documented in tools/sequence-fixture.ts) and DROPPED at teardown.
"""

import unittest
from uuid import UUID

import py_boilerplate.dal as brick_dal

SUFFIX = "sx"

FIXTURE_DDL = """
CREATE TABLE IF NOT EXISTS py_boilerplate.sequences (
  created_at timestamptz DEFAULT now() NOT NULL, created_by text DEFAULT 'system' NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL, updated_by text DEFAULT 'system' NOT NULL,
  version int4 DEFAULT 1 NOT NULL, deleted_at timestamptz, deleted_by text,
  uuid uuid DEFAULT uuidv7() NOT NULL PRIMARY KEY,
  name varchar(100) NOT NULL, pattern text NOT NULL,
  step int8 DEFAULT 1 NOT NULL, start int8 DEFAULT 1 NOT NULL,
  tz varchar(100) DEFAULT 'UTC' NOT NULL,
  description_key varchar(200), sez varchar(200), sez2 varchar(200), sez3 varchar(200),
  binding_key varchar(130), revive_every varchar(30), revive_grace varchar(30), revive_slot varchar(10),
  expire_at timestamptz, switch_at timestamptz, default_from timestamptz,
  revived_from uuid, revived_at timestamptz, revived_by varchar(100)
);
CREATE TABLE IF NOT EXISTS py_boilerplate.sequence_counters (
  created_at timestamptz DEFAULT now() NOT NULL, created_by text DEFAULT 'system' NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL, updated_by text DEFAULT 'system' NOT NULL,
  version int4 DEFAULT 1 NOT NULL,
  uuid uuid DEFAULT uuidv7() NOT NULL PRIMARY KEY,
  sequence_uuid uuid NOT NULL, period_key varchar(64) DEFAULT '' NOT NULL,
  partition_key varchar(255) DEFAULT '' NOT NULL, counter int8 NOT NULL,
  last_alloc_at timestamptz, last_alloc_by varchar(100), last_alloc_count int8
);
CREATE UNIQUE INDEX IF NOT EXISTS sequence_counters_identity
  ON py_boilerplate.sequence_counters (sequence_uuid, period_key, partition_key);
CREATE TABLE IF NOT EXISTS py_boilerplate.seqnow_invoices (
  uuid uuid NOT NULL DEFAULT uuidv7() PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by text,
  version bigint NOT NULL DEFAULT 1,
  note varchar(255) NOT NULL,
  numero varchar(50)
);
"""

# W-SEQDER.1 hardening: the sequences catalog/counters are SHARED BRICK
# INFRASTRUCTURE since the test_items binding exists (patch-guaranteed,
# populated by every brick write) — never drop them: a teardown DROP poisons
# the live brick and every later suite run on this database (measured:
# relation-does-not-exist failure storm across the whole suite). The spec
# owns only its invoice table; catalog/counter state resets are scoped to
# its own binding namespace in setUp.
FIXTURE_DROP = """
DROP TABLE IF EXISTS py_boilerplate.seqnow_invoices;
"""


def _declare_entity():
    """The brick-author declaration under test — the sequence fact declared
    exactly like the TS @SequenceField: pattern/step/start/tz on the column."""
    from primebrick_dal.authoring import Auditable, column, entity, key

    @entity("seqnow_invoices", schema="py_boilerplate")
    class SeqnowInvoiceEntity(Auditable):
        uuid: UUID = key(pg_type="uuid")
        note: str = column(length=255, nullable=False)
        numero: str | None = column(
            length=50,
            nullable=True,
            sequence={"pattern": "BRK-{seq:5}", "step": 1, "start": 1, "tz": "UTC"},
        )

    return SeqnowInvoiceEntity.__entity_decl__


def _service_for(decl):
    from primebrick_dal.entity_service import make_entity_service

    meta = {
        "entity": "seqnow_invoice",
        "translation_key": "seqnow_invoice",
        "entities_ns": "py_boilerplate",
        "uid": "uuid",
        "columns": [],
    }
    return make_entity_service(
        brick_dal.dal_pool().raw,
        entity=decl,
        meta=meta,
        actor=lambda: "system:seqnow-spec",
    )


def _numero_uuid():
    from primebrick_dal.meta_derivation import sequence_bound_uuid

    return sequence_bound_uuid("seqnow_invoices.numero")


class TestSeqnowPlane(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        brick_dal.init_dal()
        conn = brick_dal.dal_pool().raw
        cur = conn.cursor()
        cur.execute(FIXTURE_DROP)  # clean any residue of an interrupted run
        cur.execute(FIXTURE_DDL)
        conn.commit()
        cur.close()

    @classmethod
    def tearDownClass(cls):
        try:
            conn = brick_dal.dal_pool().raw
            cur = conn.cursor()
            cur.execute(FIXTURE_DROP)
            conn.commit()
            cur.close()
        except Exception:
            pass

    def setUp(self):
        # every test starts from a virgin catalog + counter + entity surface:
        # allocation behavior is counter-state-dependent by construction.
        conn = brick_dal.dal_pool().raw
        cur = conn.cursor()
        cur.execute("TRUNCATE py_boilerplate.seqnow_invoices")
        cur.execute(
            "DELETE FROM py_boilerplate.sequence_counters WHERE sequence_uuid IN"
            " (SELECT uuid FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow_invoices%%')"
        )
        cur.execute("DELETE FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow_invoices%%'")
        conn.commit()
        cur.close()

    def _db(self, sql, params=()):
        conn = brick_dal.dal_pool().raw
        cur = conn.cursor()
        cur.execute(sql, params)
        try:
            rows = cur.fetchall()
        except Exception:
            rows = []
        cur.close()
        conn.commit()
        return rows

    # ── 1+2. omission allocates, increments, catalog materialized ────────

    def test_01_omission_allocates_first_code_and_materializes_catalog(self):
        decl = _declare_entity()
        svc = _service_for(decl)
        row = svc.create({"note": "first"})
        self.assertEqual(
            row.get("numero"), "BRK-00001",
            "omission on create renders the first code from start",
        )
        seq_rows = self._db(
            "SELECT uuid::text, name, pattern, step, start, tz, binding_key FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow_invoices%%'"
        )
        self.assertEqual(len(seq_rows), 1, "the catalog row materializes on first use")
        seq_uuid, name, pattern, step, start, tz, binding_key = seq_rows[0]
        self.assertEqual(name, "seqnow_invoices.numero")
        self.assertEqual(pattern, "BRK-{seq:5}")
        self.assertEqual((step, start, tz), (1, 1, "UTC"))
        self.assertEqual(binding_key, "seqnow_invoices.numero")
        self.assertEqual(
            seq_uuid, _numero_uuid(),
            "the catalog uuid is the deterministic binding identity — known before it exists",
        )
        counters = self._db(
            "SELECT sequence_uuid::text, period_key, partition_key, counter, last_alloc_count"
            " FROM py_boilerplate.sequence_counters WHERE sequence_uuid IN (SELECT uuid FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow_invoices%%')"
        )
        self.assertEqual(len(counters), 1)
        self.assertEqual(counters[0][0], seq_uuid)
        self.assertEqual(counters[0][1], "", "period-free pattern keys empty")
        self.assertEqual(counters[0][2], "\x1f\x1f", "partition-free tuple is the fixed 3-slot join")
        self.assertEqual(counters[0][3], 2, "counter is NEXT-TO-EMIT — 2 after one claim of one")

    def test_02_second_omission_increments(self):
        decl = _declare_entity()
        svc = _service_for(decl)
        svc.create({"note": "first"})
        row = svc.create({"note": "second"})
        self.assertEqual(row.get("numero"), "BRK-00002")

    # ── 3. raw literal rejected ──────────────────────────────────────────

    def test_03_raw_literal_rejected_typed(self):
        decl = _declare_entity()
        svc = _service_for(decl)
        with self.assertRaises(Exception) as ctx:
            svc.create({"note": "hack", "numero": "BRK-HACK-1"})
        message = str(ctx.exception)
        self.assertIn("seq-bound column accepts only a sequence directive", message)
        self.assertIn("numero", message)
        rows = self._db("SELECT count(*) FROM py_boilerplate.seqnow_invoices")
        self.assertEqual(rows[0][0], 0, "the rejected write never lands")

    # ── 4. uuid directive shares the series ──────────────────────────────

    def test_04_uuid_directive_shares_series(self):
        decl = _declare_entity()
        svc = _service_for(decl)
        svc.create({"note": "first"})
        row = svc.create({"note": "directive", "numero": {"seq": _numero_uuid()}})
        self.assertEqual(
            row.get("numero"), "BRK-00002",
            "the uuid directive allocates on the same counter namespace",
        )
        seq_count = self._db("SELECT count(*) FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow_invoices%%'")
        self.assertEqual(seq_count[0][0], 1, "no duplicate series materializes")

    # ── 5. expr directive materializes + honors step/start ───────────────

    def test_05_expr_directive_materializes_and_honors_step_start(self):
        decl = _declare_entity()
        svc = _service_for(decl)
        directive = {"seq": {"pattern": "STP-{seq:4}", "step": 10, "start": 100, "tz": "UTC"}}
        row1 = svc.create({"note": "big-steps", "numero": dict(directive)})
        row2 = svc.create({"note": "big-steps-2", "numero": dict(directive)})
        self.assertEqual(row1.get("numero"), "STP-0100")
        self.assertEqual(row2.get("numero"), "STP-0110", "the second expr claim steps by 10")
        seq_rows = self._db(
            "SELECT name, binding_key FROM py_boilerplate.sequences WHERE binding_key LIKE %s",
            ("%@expr_%",),
        )
        self.assertEqual(len(seq_rows), 1, "the expression sequence materializes once, shared")
        self.assertTrue(seq_rows[0][1].startswith("seqnow_invoices.numero@expr_"))

    # ── 6. business date renders tokens + period_key ─────────────────────

    def test_06_at_directive_renders_date_tokens_and_period(self):
        decl = _declare_entity()
        svc = _service_for(decl)
        row = svc.create({
            "note": "dated",
            "numero": {"seq": {
                "pattern": "FAT-{yyyy}-{seq:4}", "step": 1, "start": 1, "tz": "UTC",
                "at": "2024-06-15T10:00:00.000Z",
            }},
        })
        self.assertEqual(row.get("numero"), "FAT-2024-0001")
        counters = self._db("SELECT period_key FROM py_boilerplate.sequence_counters WHERE sequence_uuid IN (SELECT uuid FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow_invoices%%')")
        self.assertEqual(counters[0][0], "2024", "the counter period follows the business date")

    # ── 7. update never re-allocates ─────────────────────────────────────

    def test_07_update_omitting_never_reallocates(self):
        decl = _declare_entity()
        svc = _service_for(decl)
        row = svc.create({"note": "first"})
        updated = svc.update(row["uuid"], {"note": "edited", "version": row["version"]})
        self.assertEqual(updated.get("numero"), "BRK-00001", "the stored value survives untouched")
        counters = self._db("SELECT counter, last_alloc_count FROM py_boilerplate.sequence_counters WHERE sequence_uuid IN (SELECT uuid FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow_invoices%%')")
        self.assertEqual(counters[0][0], 2, "no claim consumed by the update")

    # ── 8. atomicity — failing write rolls the counter back ──────────────

    def test_08_write_failure_rolls_counter_back(self):
        decl = _declare_entity()
        svc = _service_for(decl)
        svc.create({"note": "valid"})
        try:
            svc.create({"note": None, "numero": {"seq": _numero_uuid()}})
        except Exception:
            pass
        counters = self._db("SELECT counter FROM py_boilerplate.sequence_counters WHERE sequence_uuid IN (SELECT uuid FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow_invoices%%')")
        self.assertEqual(
            counters[0][0], 2,
            "the rolled-back claim returns the range — next-to-emit stays 2, no holes",
        )
        row = svc.create({"note": "after-failure"})
        self.assertEqual(
            row.get("numero"), "BRK-00002",
            "the counter was NOT burned by the failed write",
        )

    # ── 9. bulk contiguous allocation ────────────────────────────────────

    def test_09_bulk_omission_allocates_contiguous_range(self):
        decl = _declare_entity()
        svc = _service_for(decl)
        rows = [{"note": "b1"}, {"note": "b2"}, {"note": "b3"}]
        result = svc.bulk_create(rows)
        self.assertEqual(result["affected"], 3)
        # the reference anatomy: input row dicts carry the resolved literals
        # after the call by construction — the rendered codes included.
        numeros = [r.get("numero") for r in rows]
        self.assertEqual(numeros, ["BRK-00001", "BRK-00002", "BRK-00003"])
        counters = self._db("SELECT counter, last_alloc_count FROM py_boilerplate.sequence_counters WHERE sequence_uuid IN (SELECT uuid FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow_invoices%%')")
        self.assertEqual(counters[0][0], 4, "one contiguous claim of 3 — next-to-emit 4")
        self.assertEqual(counters[0][1], 3, "last_alloc_count records the group claim size")

    # ── 10. update WITH directive reallocates explicitly ─────────────────

    def test_10_update_with_directive_reallocates(self):
        decl = _declare_entity()
        svc = _service_for(decl)
        row = svc.create({"note": "first"})
        updated = svc.update(row["uuid"], {
            "note": "edited",
            "version": row["version"],
            "numero": {"seq": {"pattern": "NEW-{seq:3}", "step": 1, "start": 50, "tz": "UTC"}},
        })
        self.assertEqual(
            updated.get("numero"), "NEW-050",
            "an explicit directive on update reallocates — never a silent keep",
        )


if __name__ == "__main__":
    unittest.main()
