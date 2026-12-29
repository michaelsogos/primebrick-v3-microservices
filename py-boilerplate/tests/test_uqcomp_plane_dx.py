"""W-UQCOMP.1 spec — composite unique groups end-user contract, measured
before the implementation exists (RED). The end-user of this plane is the
PLATFORM-INTERNAL caller — same as the bulk-create plane: never the wire.

The contract being measured (mirror of repository.ts uniqueConflictGroups
:2485-2508 + bulkConflictPredicates :2971-3060, scoped per the wave ledger):

1. AUTHORING — a column accepts `unique=("name", order)` (mirror of the TS
   overloaded `@Unique()` / `@Unique("name", order)`): the class builds and
   the derived decl carries the named memberships in declaration order.
2. AUTHORING VALIDATION — malformed groups refuse at declaration time with
   typed errors (boot error, never a runtime surprise): empty group name,
   non-int order.
3. COMPOSITE CONFLICT in bulk_create — a batch row duplicating an existing
   (code, sez) pair EXACTLY refuses typed ERR04 naming the group with the
   full keys; the innocent sibling never lands (atomic batch).
4. NO FALSE POSITIVE — same `code` with a DIFFERENT `sez` inserts cleanly:
   the group predicate is the AND of every member, never per-column.
5. NULLS DISTINCT (the default) — two rows sharing `code` with NULL `sez`
   BOTH land: a NULL member never conflicts, mirroring PG semantics.
6. NULLS NOT DISTINCT — an entity whose unique-index spec declares
   nulls_not_distinct=True refuses the second NULL-member pair typed ERR04.
7. SINGLE-COLUMN REGRESSION — the bare `unique=True` shape is byte-stable:
   constraint reported is the column sqlName, ERR04/ERR05 split unchanged.
8. CONFLICTKEYS NARROWING — bulk_create(rows, conflict_keys=[...]) checks
   ONLY the group whose member set matches exactly; unknown keys refuse
   typed; keys matching no group refuse typed.
9. ERR05 COMPOSITE — conflict only on soft-deleted rows stays ERR05 even
   when the conflicting identity is composite.
10. DDL RULE — the fixture table carries the composite unique INDEX with
    the partial aliveOnly clause (`WHERE deleted_at IS NULL`) exactly as
    the documented emission rules prescribe (the rule the brick author
    applies when writing the patch by hand, until the diff-tool frontier).

Runs against the dev database through the in-process brick boot — the
canonical DX-spec shape. The fixture tables are created by the spec itself
(DDL hand-authored per the wave rules) and DROPPED at teardown: zero
shared-surface residue.
"""

import threading
import time
import unittest
from uuid import UUID

import py_boilerplate.dal as brick_dal

SUFFIX = f"uq{int(time.time() * 1000) % 10_000_000}"

FIXTURE_DDL = """
CREATE TABLE IF NOT EXISTS py_boilerplate.uqcomp_fixtures (
  uuid uuid NOT NULL DEFAULT uuidv7() PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by text,
  version bigint NOT NULL DEFAULT 1,
  deleted_at timestamptz,
  deleted_by text,
  code varchar(40) NOT NULL,
  sez varchar(10),
  solo varchar(40) NOT NULL,
  note text
);
CREATE UNIQUE INDEX IF NOT EXISTS uqcomp_identity ON py_boilerplate.uqcomp_fixtures (code, sez) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uqcomp_fixtures_solo_uq ON py_boilerplate.uqcomp_fixtures (solo) WHERE deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS py_boilerplate.uqcomp_nnd_fixtures (
  uuid uuid NOT NULL DEFAULT uuidv7() PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by text,
  version bigint NOT NULL DEFAULT 1,
  deleted_at timestamptz,
  deleted_by text,
  code varchar(40) NOT NULL,
  sez varchar(10)
);
CREATE UNIQUE INDEX IF NOT EXISTS uqcomp_nnd ON py_boilerplate.uqcomp_nnd_fixtures (code, sez) NULLS NOT DISTINCT WHERE deleted_at IS NULL;
"""

FIXTURE_DROP = """
DROP TABLE IF EXISTS py_boilerplate.uqcomp_fixtures;
DROP TABLE IF EXISTS py_boilerplate.uqcomp_nnd_fixtures;
"""


def _declare_fixtures():
    """Fixture entity declarations — the authoring surface under test. Uses
    the wave's overloaded `unique` param: True bare (single), or the tuple
    (group_name, order) for composite membership — mirror of @Unique."""
    from primebrick_dal.authoring import Auditable, Deletable, column, entity, key

    @entity("uqcomp_fixtures", schema="py_boilerplate")
    class UqcompFixtureEntity(Auditable, Deletable):
        uuid: UUID = key(pg_type="uuid")
        code: str = column(length=40, nullable=False, unique=("uqcomp_identity", 0))
        sez: str | None = column(length=10, nullable=True, unique=("uqcomp_identity", 1))
        solo: str = column(length=40, nullable=False, unique=True)
        note: str | None = column(nullable=True)

    @entity(
        "uqcomp_nnd_fixtures",
        schema="py_boilerplate",
        unique_indexes=[{"name": "uqcomp_nnd", "nulls_not_distinct": True}],
    )
    class UqcompNndEntity(Auditable, Deletable):
        uuid: UUID = key(pg_type="uuid")
        code: str = column(length=40, nullable=False, unique=("uqcomp_nnd", 0))
        sez: str | None = column(length=10, nullable=True, unique=("uqcomp_nnd", 1))

    return UqcompFixtureEntity.__entity_decl__, UqcompNndEntity.__entity_decl__


def _service_for(decl):
    """The governed composition — same factory shape the brick services use,
    minimal meta (the write plane derives its facts from the decl itself)."""
    from primebrick_dal.entity_service import make_entity_service

    meta = {
        "entity": decl.entity_api_name if hasattr(decl, "entity_api_name") else "uqcomp_fixture",
        "translation_key": "uqcomp_fixture",
        "entities_ns": "py_boilerplate",
        "uid": "uuid",
        "columns": [],
    }
    return make_entity_service(
        brick_dal.dal_pool().raw,
        entity=decl,
        meta=meta,
        actor=lambda: "system:uqcomp-spec",
    )


class TestUqcompPlane(unittest.TestCase):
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

    # ── 1+2. authoring acceptance + validation ────────────────────────────

    def test_01_composite_group_declaration_builds_with_ordered_memberships(self):
        decl, _nnd = _declare_fixtures()
        code = decl.column("code")
        sez = decl.column("sez")
        self.assertIsNotNone(code, "decl must carry the code column")
        self.assertEqual(
            (code.unique_group["name"], code.unique_group["order"]), ("uqcomp_identity", 0),
            "code joins the named group at order 0",
        )
        self.assertEqual(
            (sez.unique_group["name"], sez.unique_group["order"]), ("uqcomp_identity", 1),
            "sez joins the named group at order 1 — the AND composition order is a declaration fact",
        )

    def test_02_malformed_group_refuses_typed_at_declaration(self):
        from primebrick_dal.authoring import Auditable, Deletable, column, entity, key

        with self.assertRaises(TypeError) as ctx:
            @entity("uqcomp_bad", schema="py_boilerplate")
            class BadEmpty(Auditable, Deletable):
                uuid: UUID = key(pg_type="uuid")
                code: str = column(length=40, nullable=False, unique=("", 0))
        self.assertIn("unique", str(ctx.exception).lower(), "the refusal names the offending facet")

    # ── 3. composite conflict exact → ERR04 + atomic batch ────────────────

    def test_03_composite_exact_duplicate_refuses_err04_batch_atomic(self):
        decl, _nnd = _declare_fixtures()
        svc = _service_for(decl)
        svc.create({"code": f"c3-{SUFFIX}", "sez": "A", "solo": f"s3-{SUFFIX}"})
        rows = [
            {"code": f"c3-{SUFFIX}", "sez": "A", "solo": f"s3b-{SUFFIX}"},  # exact composite duplicate
            {"code": f"c3innocent-{SUFFIX}", "sez": "B", "solo": f"s3c-{SUFFIX}"},
        ]
        with self.assertRaises(Exception) as ctx:
            svc.bulk_create(rows)
        blob = str(ctx.exception) + "|" + str(getattr(ctx.exception, "sqlstate", "") or "")
        self.assertIn("ERR04", blob, f"composite conflict must surface ERR04 — got: {str(ctx.exception)[:200]}")
        self.assertIn(
            "uqcomp_identity", blob,
            "the group NAME is reported — the operator reads WHICH identity was violated",
        )
        count = self._db("SELECT count(*) FROM py_boilerplate.uqcomp_fixtures WHERE code = %s", (f"c3innocent-{SUFFIX}",))
        self.assertEqual(count[0][0], 0, "the innocent sibling NEVER lands — atomic batch")

    # ── 4. same code, different sez → inserts ─────────────────────────────

    def test_04_same_code_different_sez_is_no_conflict(self):
        decl, _nnd = _declare_fixtures()
        svc = _service_for(decl)
        svc.create({"code": f"c4-{SUFFIX}", "sez": "A", "solo": f"s4-{SUFFIX}"})
        result = svc.bulk_create([{"code": f"c4-{SUFFIX}", "sez": "B", "solo": f"s4b-{SUFFIX}"}])
        self.assertEqual(result.get("affected"), 1, "different sez is a different identity — must insert")

    # ── 5. NULLS DISTINCT default — NULL member never conflicts ───────────

    def test_05_null_member_never_conflicts_by_default(self):
        decl, _nnd = _declare_fixtures()
        svc = _service_for(decl)
        svc.bulk_create([{"code": f"c5-{SUFFIX}", "sez": None, "solo": f"s5-{SUFFIX}"}])
        result = svc.bulk_create([{"code": f"c5-{SUFFIX}", "sez": None, "solo": f"s5b-{SUFFIX}"}])
        self.assertEqual(result.get("affected"), 1, "NULLS DISTINCT — the second NULL-sez row must land")

    # ── 6. NULLS NOT DISTINCT — spec-declared → NULL conflicts ────────────

    def test_06_nulls_not_distinct_spec_makes_null_conflict(self):
        _decl, nnd = _declare_fixtures()
        svc = _service_for(nnd)
        svc.bulk_create([{"code": f"c6-{SUFFIX}", "sez": None}])
        with self.assertRaises(Exception) as ctx:
            svc.bulk_create([{"code": f"c6-{SUFFIX}", "sez": None}])
        blob = str(ctx.exception) + "|" + str(getattr(ctx.exception, "sqlstate", "") or "")
        self.assertIn("ERR04", blob, f"nnd NULL pair must conflict — got: {str(ctx.exception)[:200]}")

    # ── 7. single-unique regression byte-stable ───────────────────────────

    def test_07_bare_single_unique_constraint_name_is_sqlname(self):
        decl, _nnd = _declare_fixtures()
        svc = _service_for(decl)
        svc.create({"code": f"c7-{SUFFIX}", "sez": "X", "solo": f"s7-{SUFFIX}"})
        with self.assertRaises(Exception) as ctx:
            svc.create({"code": f"c7b-{SUFFIX}", "sez": "Y", "solo": f"s7-{SUFFIX}"})
        blob = str(ctx.exception) + "|" + str(getattr(ctx.exception, "sqlstate", "") or "")
        self.assertIn("ERR04", blob, "single unique conflict stays ERR04")
        self.assertIn("solo", blob, "the reported constraint is the column sqlName — byte-stable regression")

    # ── 8. conflictKeys narrowing ─────────────────────────────────────────

    def test_08_conflict_keys_narrows_checked_groups(self):
        """Reference semantics measured (repository.ts:4896-4899): narrowing
        removes ONLY the typed pre-write detection — the final INSERT is a
        plain INSERT..SELECT with no ON CONFLICT, so a narrowed-out violation
        surfaces as the RAW PG error naming the physical index, never as the
        typed ERR04 envelope. The RED authoring of this test assumed
        "unchecked = inserts cleanly" — wrong mental model, corrected against
        the measured reference contract (ledgered)."""
        decl, _nnd = _declare_fixtures()
        svc = _service_for(decl)
        svc.create({"code": f"c8-{SUFFIX}", "sez": "A", "solo": f"s8-{SUFFIX}"})
        # narrowing to the composite group: a solo-only conflict escapes the
        # typed detection and the physical index bites at insert time
        with self.assertRaises(Exception) as ctx:
            svc.bulk_create(
                [{"code": f"c8new-{SUFFIX}", "sez": "Z", "solo": f"s8-{SUFFIX}"}],
                conflict_keys=["code", "sez"],
            )
        blob = str(ctx.exception)
        self.assertNotIn("ERR04", blob, "the narrowed-out conflict is NOT the typed envelope")
        self.assertIn(
            "uqcomp_fixtures_solo_uq", blob,
            "the raw database error names the physical index — the reference-faithful narrowed behavior",
        )
        # the narrowed group itself keeps the typed detection
        with self.assertRaises(Exception) as ctx2:
            svc.bulk_create(
                [{"code": f"c8-{SUFFIX}", "sez": "A", "solo": f"s8diff-{SUFFIX}"}],
                conflict_keys=["code", "sez"],
            )
        self.assertIn("ERR04", str(ctx2.exception), "the narrowed-IN group keeps typed ERR04 detection")
        # unknown key refuses typed
        with self.assertRaises(Exception) as ctx3:
            svc.bulk_create([{"code": "x", "solo": "y"}], conflict_keys=["no_such_column"])
        self.assertIn("unknown", str(ctx3.exception).lower(), "unknown conflict key refuses typed")
        # valid column matching no unique group refuses typed
        with self.assertRaises(Exception) as ctx4:
            svc.bulk_create([{"code": "x", "solo": "y"}], conflict_keys=["note"])
        self.assertIn("match no unique constraint", str(ctx4.exception), "keys matching no group refuse typed")

    # ── 9. composite conflict on soft-deleted only → ERR05 ────────────────

    def test_09_composite_soft_deleted_conflict_is_err05(self):
        decl, _nnd = _declare_fixtures()
        svc = _service_for(decl)
        victim = svc.create({"code": f"c9-{SUFFIX}", "sez": "A", "solo": f"s9-{SUFFIX}"})
        svc.delete(victim["uuid"], victim["version"])
        with self.assertRaises(Exception) as ctx:
            svc.bulk_create([{"code": f"c9-{SUFFIX}", "sez": "A", "solo": f"s9b-{SUFFIX}"}])
        blob = str(ctx.exception) + "|" + str(getattr(ctx.exception, "sqlstate", "") or "")
        self.assertIn("ERR05", blob, f"composite soft-deleted conflict stays ERR05 — got: {str(ctx.exception)[:200]}")

    # ── 10. DDL rule — composite partial index physically present ─────────

    def test_10_fixture_table_carries_partial_composite_unique_index(self):
        rows = self._db(
            "SELECT indexdef FROM pg_indexes WHERE schemaname='py_boilerplate' AND tablename='uqcomp_fixtures' AND indexname='uqcomp_identity'"
        )
        self.assertEqual(len(rows), 1, "the composite unique index exists")
        definition = rows[0][0].lower()
        self.assertIn("(code, sez)", definition.replace('"', ""), "the index covers both members in order")
        self.assertIn("deleted_at is null", definition, "the aliveOnly partial clause is present (deletable default)")
        # rule 4 — the nnd fixture carries the NULLS NOT DISTINCT clause physically
        nnd_rows = self._db(
            "SELECT indexdef FROM pg_indexes WHERE schemaname='py_boilerplate' AND tablename='uqcomp_nnd_fixtures' AND indexname='uqcomp_nnd'"
        )
        self.assertEqual(len(nnd_rows), 1, "the nnd composite unique index exists")
        self.assertIn("nulls not distinct", nnd_rows[0][0].lower(), "nulls_not_distinct spec emits the physical clause (rule 4)")
        # rule 2 — the bare single unique carries the auto-named <table>_<col>_uq index
        solo_rows = self._db(
            "SELECT indexdef FROM pg_indexes WHERE schemaname='py_boilerplate' AND tablename='uqcomp_fixtures' AND indexname='uqcomp_fixtures_solo_uq'"
        )
        self.assertEqual(len(solo_rows), 1, "the auto-named single-column index exists (rule 2)")


if __name__ == "__main__":
    unittest.main()
