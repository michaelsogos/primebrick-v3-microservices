"""W-SEQNOW.2 spec — the generational-revive end-user contract, measured
before the implementation exists (RED). The end-user of this plane is the
brick author: declares a sequence-bound column carrying revive facts, and
the series rolls generations by itself on the calendar boundary.

The contract being measured (reference semantics, repository.ts:1148-1271
+ core/sequence.ts revive math):

1. DECL VALIDATION AT BOOT — broken revive facts (unparseable every, slot
   outside the pattern, unadvanceable slot value) are decoration-time
   errors, never runtime surprises at the first boundary.
2. MATERIALIZE COMPUTES ANCHORS — a reviving decl lands with expire_at
   (first period boundary strictly after materialization in the row tz)
   and switch_at (expire + grace; no grace → expire); a non-reviving decl
   keeps both NULL (no regression).
3. PRE-EXPIRE REVIVE IS A NO-OP — the sweep with now before expire_at
   revives nothing, retires nothing.
4. EXPIRED ROW CHAINS A SUCCESSOR — now past expire_at: exactly one new
   row — slot advanced parse-and-preserve (2025→2026), name chained
   base#label, expire_at the next calendar boundary after the
   predecessor's (never compressed), default_from = the predecessor's
   expire boundary, binding_key/pattern/step/start/tz carried,
   revived_from/at/by stamped.
5. ALLOCATION RESOLVES THE NEW GENERATION — post-revive omission renders
   the advanced sezionale and restarts the counter from start.
6. BACKDATING + RESOLUTION INTEGRITY — (a) the grace window keeps the
   retired-to-be generation allocatable by explicit uuid pinning (the
   operator path); (b) past grace, write-time resolution serves the owning
   generation and never resurrects the retired row. NOTE — the reference
   wire gate (parseSequenceDirective) EXCLUDES revive facts from expr
   directives: revive enters via authoring decls or operator rows only,
   so the expr at-axis automatic resolution is not end-user-reachable
   today (operator surface ledgered W-SEQNOW.3+).
7. LATE CATCH-UP CHAINS REAL PERIODS — a now far in the future chains one
   generation per period, never skipping: each intermediate period is a
   real catalog row documents can resolve.
8. PHASE B RETIRES PAST switch_at — and ONLY past switch_at: an expired
   row inside its grace window survives queryable.
9. AT-PIN FIRES ONCE — revive_every '@at <RFC3339>' fires once; the
   successor inherits NULL every/grace/expire/switch axes and lives as
   the permanent final generation (the literal never propagates;
   revive_slot copies over — inert vestigial data, reference-exact).
10. INDEPENDENT PHYSICAL TRUTH — every generation fact verified by raw SQL
    outside the write path; counters never leak across generations.

Time design (the coherent-travel doctrine, mirroring the reference test
methodology in sequence-revive.test.ts): materialization lives in REAL
time, the sweep lives in INJECTED time — mixing them incoherently makes
post-revive allocation unresolvable (the successor's ownership window
hasn't started at real-now). Tests that measure post-revive allocation
therefore SEED the reviving generation directly in the catalog — the
operator-managed surface — with a fully controlled past timeline, exactly
like the reference seedReviving helper. Tests measuring materialize
anchors or sweep construction alone stay on the real-time decl path.
"""

import unittest
from datetime import datetime, timedelta, timezone
from uuid import UUID

import py_boilerplate.dal as brick_dal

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
CREATE TABLE IF NOT EXISTS py_boilerplate.seqnow2_invoices (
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
DROP TABLE IF EXISTS py_boilerplate.seqnow2_invoices;
"""

REVIVING_DECL = {
    "pattern": "FAT-{sez}-{seq:4}",
    "step": 1,
    "start": 1,
    "tz": "UTC",
    "sez": "2026",
    "revive_every": "1 year",
    "revive_slot": "sez",
}

BINDING = "seqnow2_invoices.numero"


def sequence_bound_uuid_probe():
    from primebrick_dal.meta_derivation import sequence_bound_uuid

    return sequence_bound_uuid(BINDING)


def _declare_entity(sequence_decl=REVIVING_DECL):
    from primebrick_dal.authoring import Auditable, column, entity, key

    @entity("seqnow2_invoices", schema="py_boilerplate")
    class Seqnow2InvoiceEntity(Auditable):
        uuid: UUID = key(pg_type="uuid")
        note: str = column(length=255, nullable=False)
        numero: str | None = column(length=50, nullable=True, sequence=dict(sequence_decl))

    return Seqnow2InvoiceEntity.__entity_decl__


def _service_for(decl):
    from primebrick_dal.entity_service import make_entity_service

    meta = {
        "entity": "seqnow2_invoice",
        "translation_key": "seqnow2_invoice",
        "entities_ns": "py_boilerplate",
        "uid": "uuid",
        "columns": [],
    }
    return make_entity_service(
        brick_dal.dal_pool().raw,
        entity=decl,
        meta=meta,
        actor=lambda: "system:seqnow2-spec",
    )


def _revive(now, only_uuid=None):
    """The primitive under test — called with an explicit injected now,
    exactly like the reference test surface."""
    from primebrick_dal.sequence_runtime import sequence_revive

    return sequence_revive(
        brick_dal.dal_pool().raw, "py_boilerplate", "system:seqnow2-spec",
        now=now, only_uuid=only_uuid,
    )


def _utc(y, mo, d, h=0, mi=0):
    return datetime(y, mo, d, h, mi, tzinfo=timezone.utc)


class TestSeqnow2Revive(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        brick_dal.init_dal()
        conn = brick_dal.dal_pool().raw
        cur = conn.cursor()
        cur.execute(FIXTURE_DROP)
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
        conn = brick_dal.dal_pool().raw
        cur = conn.cursor()
        cur.execute("TRUNCATE py_boilerplate.seqnow2_invoices")
        cur.execute(
            "DELETE FROM py_boilerplate.sequence_counters WHERE sequence_uuid IN"
            " (SELECT uuid FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow2_invoices%%')"
        )
        cur.execute("DELETE FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow2_invoices%%'")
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

    def _seed_reviving(self, sez="2025", every="1 year", slot="sez", grace=None,
                       expire="2026-01-01T00:00:00+00:00", switch=None,
                       default_from="2025-01-01T00:00:00+00:00",
                       pattern="FAT-{sez}-{seq:4}"):
        """The controlled-timeline seed — mirror of the reference
        seedReviving: the reviving generation written directly into the
        catalog (the operator-managed surface) with fully controlled
        anchors, so sweep-time and allocation-time stay coherent."""
        self._db(
            "INSERT INTO py_boilerplate.sequences "
            "(uuid, name, pattern, step, start, tz, sez, revive_every, revive_grace,"
            " revive_slot, expire_at, switch_at, default_from, binding_key) "
            "VALUES (%s, %s, %s, 1, 1, 'UTC', %s, %s, %s, %s, %s::timestamptz, %s::timestamptz,"
            " %s::timestamptz, %s)",
            [
                sequence_bound_uuid_probe(), BINDING, pattern, sez, every, grace,
                slot, expire, switch if switch is not None else expire, default_from, BINDING,
            ],
        )
        return sequence_bound_uuid_probe()

    # ── 1. decl validation at boot ───────────────────────────────────────

    def test_01a_unparseable_every_rejected_at_decoration(self):
        try:
            _declare_entity({**REVIVING_DECL, "revive_every": "whenever"})
            self.fail("an unparseable revive_every must be a boot error")
        except TypeError as e:
            self.assertIn("revive_every", str(e))

    def test_01b_slot_outside_pattern_rejected(self):
        try:
            _declare_entity({**REVIVING_DECL, "revive_slot": "sez2"})
            self.fail("a revive_slot the pattern does not use must be a boot error")
        except TypeError as e:
            self.assertIn("revive_slot", str(e))

    def test_01c_unadvanceable_slot_value_rejected(self):
        try:
            # free-text slot can never advance under derivePeriodLabel
            _declare_entity({**REVIVING_DECL, "sez": "alpha"})
            self.fail("an unadvanceable slot value must be a boot error")
        except TypeError as e:
            self.assertIn("sez", str(e))

    def test_01d_every_requires_slot(self):
        try:
            bad = dict(REVIVING_DECL)
            del bad["revive_slot"]
            _declare_entity(bad)
            self.fail("revive_every without revive_slot must be a boot error")
        except TypeError as e:
            self.assertIn("revive_slot", str(e))

    # ── 2. materialize computes anchors ──────────────────────────────────

    def test_02_reviving_decl_materializes_anchors(self):
        decl = _declare_entity()
        svc = _service_for(decl)
        svc.create({"note": "anchor probe"})
        rows = self._db(
            "SELECT expire_at, switch_at, revive_every, revive_slot, sez, default_from "
            "FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow2_invoices%%'"
        )
        self.assertEqual(len(rows), 1)
        expire_at, switch_at, every, slot, sez, default_from = rows[0]
        self.assertEqual((every, slot, sez), ("1 year", "sez", "2026"))
        self.assertIsNotNone(expire_at, "a reviving row lands with expire_at computed")
        self.assertIsNotNone(switch_at, "switch_at = expire + grace (no grace → expire)")
        self.assertIsNotNone(default_from)
        # the boundary is calendar-anchored: the first Jan-1 strictly after
        # materialization in UTC — midnight exactly, never a rolling +365d.
        self.assertEqual((expire_at.month, expire_at.day, expire_at.hour, expire_at.minute), (1, 1, 0, 0))
        self.assertEqual(expire_at, switch_at, "no grace declared → switch coincides with expire")

    def test_02b_non_reviving_decl_keeps_null_anchors(self):
        decl = _declare_entity({"pattern": "BRK-{seq:5}", "step": 1, "start": 1, "tz": "UTC"})
        svc = _service_for(decl)
        svc.create({"note": "plain"})
        rows = self._db("SELECT expire_at, switch_at, revive_every FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow2_invoices%%'")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0], (None, None, None), "non-reviving rows never grow anchors")

    # ── 3+4. the sweep: no-op pre-expiry, successor post-expiry ─────────

    def test_03_pre_expire_revive_is_noop(self):
        self._seed_reviving(expire="2026-06-01T00:00:00+00:00", switch="2026-07-01T00:00:00+00:00")
        res = _revive(now=_utc(2026, 3, 15))
        self.assertEqual(res["revived"], [], "nothing due before the boundary")
        self.assertEqual(res["switched"], [])
        rows = self._db("SELECT count(*) FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow2_invoices%%'")
        self.assertEqual(rows[0][0], 1, "no successor appears pre-expiry")

    def test_04_expired_row_chains_successor(self):
        gen0_uuid = self._seed_reviving(grace="30 days", switch="2026-01-31T00:00:00+00:00")
        gen0_expire = _utc(2026, 1, 1)
        # fire inside the grace window — the predecessor survives queryable.
        res = _revive(now=_utc(2026, 1, 15))
        self.assertEqual(len(res["revived"]), 1, "exactly one successor chained")
        edge = res["revived"][0]
        self.assertEqual(edge["from_uuid"], gen0_uuid)
        rows = self._db(
            "SELECT uuid::text, name, sez, expire_at, switch_at, default_from, binding_key, "
            "revive_every, revive_slot, revived_from::text, revived_by, pattern, step, start, tz "
            "FROM py_boilerplate.sequences WHERE deleted_at IS NULL AND binding_key LIKE 'seqnow2_invoices%%' ORDER BY created_at"
        )
        self.assertEqual(len(rows), 2, "the successor is a real row, the predecessor survives inside grace")
        succ = rows[1]
        self.assertEqual(succ[1], "seqnow2_invoices.numero#2026", "name chained base + slot label")
        self.assertEqual(succ[2], "2026", "slot advanced parse-and-preserve 2025→2026")
        self.assertEqual(succ[5], gen0_expire, "default_from = the predecessor's expire boundary")
        self.assertEqual(succ[6], BINDING, "binding_key survives the revive")
        self.assertEqual((succ[7], succ[8]), ("1 year", "sez"), "the cadence outlives the row")
        self.assertEqual(succ[9], gen0_uuid, "revived_from chains the lineage")
        self.assertEqual(succ[10], "system:seqnow2-spec")
        self.assertEqual((succ[11], succ[12], succ[13], succ[14]), ("FAT-{sez}-{seq:4}", 1, 1, "UTC"))
        # successor expiry: the next Jan-1 AFTER the predecessor's — the
        # chained calendar never compresses a period.
        self.assertEqual(succ[3], _utc(2027, 1, 1))
        # successor switch: expire + the carried 30-day grace.
        self.assertEqual(succ[4], _utc(2027, 1, 31))

    # ── 5+6. resolution across generations ───────────────────────────────

    def test_05_post_revive_allocation_uses_new_generation(self):
        decl = _declare_entity()
        svc = _service_for(decl)
        self._seed_reviving()
        first = svc.create({"note": "gen0 doc"})
        self.assertEqual(first.get("numero"), "FAT-2025-0001")
        _revive(now=_utc(2026, 6, 1))
        second = svc.create({"note": "gen1 doc"})
        self.assertEqual(
            second.get("numero"), "FAT-2026-0001",
            "post-revive omission renders the advanced sezionale and restarts the counter",
        )
        counters = self._db(
            "SELECT sequence_uuid::text, counter FROM py_boilerplate.sequence_counters WHERE sequence_uuid IN (SELECT uuid FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow2_invoices%%') ORDER BY created_at"
        )
        self.assertEqual(len(counters), 2, "each generation owns its counter series")
        self.assertTrue(all(c[1] == 2 for c in counters), "both counters next-to-emit 2 after one claim each")

    def test_06a_grace_keeps_old_generation_allocatable_by_uuid(self):
        # the operator backdating path for the default series: pin the old
        # generation explicitly — the grace window keeps it alive exactly
        # so this resolution keeps working (reference: revive_grace doc).
        decl = _declare_entity()
        svc = _service_for(decl)
        gen0_uuid = self._seed_reviving(grace="30 days", switch="2026-01-31T00:00:00+00:00")
        svc.create({"note": "gen0 doc"})
        _revive(now=_utc(2026, 1, 15))
        backdated = svc.create({
            "note": "backdated",
            "numero": {"seq": {"uuid": gen0_uuid, "at": "2025-06-15T10:00:00Z"}},
        })
        self.assertEqual(
            backdated.get("numero"), "FAT-2025-0002",
            "the pinned old generation keeps allocating inside its grace window",
        )

    def test_06b_write_time_resolution_after_grace_expiry(self):
        # after the grace window closes AND the successor owns write-time,
        # omission allocates on the new generation while the retired row is
        # physically preserved but invisible — resolution never resurrects.
        decl = _declare_entity()
        svc = _service_for(decl)
        self._seed_reviving(grace="5 days", switch="2026-01-06T00:00:00+00:00")
        svc.create({"note": "gen0 doc"})
        _revive(now=_utc(2026, 1, 7))
        retired = self._db("SELECT count(*) FROM py_boilerplate.sequences WHERE deleted_at IS NOT NULL AND binding_key LIKE 'seqnow2_invoices%%'")
        self.assertEqual(retired[0][0], 1, "gen0 retired past the grace window")
        row = svc.create({"note": "gen1 doc"})
        self.assertEqual(
            row.get("numero"), "FAT-2026-0001",
            "write-time resolution serves the owning generation — never the retired row",
        )

    # ── 7. late catch-up chains real periods ─────────────────────────────

    def test_07_late_catchup_chains_one_generation_per_period(self):
        decl = _declare_entity()
        svc = _service_for(decl)
        # gen0 expired Jan-1-2023 — the job slept three and a half years.
        self._seed_reviving(
            sez="2022", expire="2023-01-01T00:00:00+00:00", switch="2023-01-01T00:00:00+00:00",
            default_from="2022-01-01T00:00:00+00:00",
        )
        svc.create({"note": "seed doc"})
        fire = _utc(2026, 6, 15)
        res = _revive(now=fire)
        # the chain advances one real period at a time until the generation
        # owning `fire` exists: 2023, 2024, 2025, 2026 — four successors.
        self.assertEqual(len(res["revived"]), 4, "every expired period chained in one sweep")
        rows = self._db("SELECT sez FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow2_invoices%%' ORDER BY created_at")
        sezs = [r[0] for r in rows]
        self.assertEqual(
            sezs, ["2022", "2023", "2024", "2025", "2026"],
            "every skipped period is a real physical row — history queryable",
        )
        # the generation owning fire is the last chained — its window
        # (Jan-1-2026 → Jan-1-2027) contains June-2026.
        last = self._db(
            "SELECT default_from, expire_at FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow2_invoices%%' ORDER BY created_at DESC LIMIT 1"
        )[0]
        self.assertEqual(last[0], _utc(2026, 1, 1))
        self.assertEqual(last[1], _utc(2027, 1, 1))
        # idempotent re-fire: a second sweep at the same now changes nothing.
        res2 = _revive(now=fire)
        self.assertEqual(res2["revived"], [], "re-fire is a no-op by construction")

    # ── 8. phase B retires past switch_at only ───────────────────────────

    def test_08_retirement_respects_grace_window(self):
        gen0_uuid = self._seed_reviving(grace="30 days", switch="2026-01-31T00:00:00+00:00")
        # inside the grace window: expired but not yet switched — survives.
        _revive(now=_utc(2026, 1, 15))
        alive = self._db("SELECT count(*) FROM py_boilerplate.sequences WHERE deleted_at IS NULL AND binding_key LIKE 'seqnow2_invoices%%'")
        self.assertEqual(alive[0][0], 2, "the expired row survives inside grace — backdated resolution needs it")
        # past the grace window: retired (soft-deleted, history queryable).
        _revive(now=_utc(2026, 2, 1))
        states = self._db(
            "SELECT deleted_at IS NOT NULL FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow2_invoices%%' ORDER BY created_at"
        )
        self.assertEqual([s[0] for s in states], [True, False], "gen0 retired, the successor lives")
        physical = self._db("SELECT count(*) FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow2_invoices%%'")
        self.assertEqual(physical[0][0], 2, "retirement is a soft delete — history stays physically queryable")

    # ── 9. at-pin fires once ─────────────────────────────────────────────

    def test_09_at_pin_fires_once_and_successor_is_final(self):
        # reference contract: an at-pin REQUIRES a dated pattern — the slot
        # advances by the pattern's own grain ('1 <period_kind>'), so a
        # period-free pattern cannot host an at-pin (construction error).
        self._seed_reviving(
            sez="2025", pattern="PIN-{yyyy}-{sez}-{seq:3}",
            every="at 2025-06-16T00:00:00Z",
            expire="2025-06-16T00:00:00+00:00", switch="2025-06-16T00:00:00+00:00",
        )
        res = _revive(now=_utc(2025, 6, 20))
        self.assertEqual(len(res["revived"]), 1)
        succ = self._db(
            "SELECT revive_every, revive_slot, expire_at, sez, switch_at, revive_grace, default_from "
            "FROM py_boilerplate.sequences WHERE binding_key LIKE 'seqnow2_invoices%%' ORDER BY created_at"
        )[1]
        self.assertEqual(
            succ[0], None, "the at-pin never propagates — successor revive_every sanitized NULL"
        )
        self.assertEqual(succ[2], None, "successor expire NULL — no further boundary")
        self.assertEqual(succ[4], None, "successor switch NULL")
        self.assertEqual(succ[5], None, "successor grace NULL")
        self.assertEqual(succ[1], "sez", "revive_slot copies over — inert vestigial data, reference-exact")
        self.assertEqual(succ[3], "2026", "the slot still advances — by the pattern's own grain (1 year)")
        self.assertEqual(succ[6], _utc(2025, 6, 16), "default_from = the pinned boundary")
        # and the chain NEVER advances again, however far now travels.
        res2 = _revive(now=_utc(2035, 1, 1))
        self.assertEqual(res2["revived"], [], "no further revive — the final generation owns the future")

    # ── 10. counters never leak across generations ───────────────────────

    def test_10_the_counter_never_leaks_across_generations(self):
        decl = _declare_entity()
        svc = _service_for(decl)
        self._seed_reviving()
        svc.create({"note": "a"})
        svc.create({"note": "b"})
        _revive(now=_utc(2026, 6, 1))
        fresh = svc.create({"note": "gen1"})
        self.assertEqual(
            fresh.get("numero"), "FAT-2026-0001",
            "the new generation restarts from start — the old counter never leaks across",
        )


if __name__ == "__main__":
    unittest.main()
