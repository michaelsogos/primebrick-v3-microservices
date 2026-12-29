"""W-WMODE.1 spec — the write-modes end-user contract, measured before the
implementation exists (RED). The end-user is the brick author: declares a
column lifecycle — write-once (set once from empty, then frozen forever)
or write-only (physically written, never read back) — and the write path,
the service read plane, and the audit funnel enforce it by construction.

The contract measured (reference semantics — repository.ts:3637-3675
freeze, :388-470 echo exclusion + audit funnel, entity-service.ts:708-722
never-read projection — frozen in golden/write-modes-runtime/vectors.json):

1. WRITE-ONCE FREEZE IS ABSOLUTE — once the column holds a value, ANY
   update touching it throws typed ValidationErrorDal with the exact
   reference message: rewriting a different value, resending the SAME
   value, nulling it out — all refused, no correction path.
2. FIRST-SET-FROM-NULL IS THE LIFECYCLE — null/empty → value succeeds.
3. THE FREEZE IS ATOMIC — a payload touching a frozen column changes
   NOTHING: the normal sibling fields keep their old values physically.
4. UPDATES NOT TOUCHING THE COLUMN ARE FREE — write-once never taxes
   writes that don't mention it.
5. WRITE-ONLY ECHO EXCLUSION — add/update echoes never carry the column,
   yet the physical row holds the written value.
6. WRITE-ONLY NEVER-READ AT SERVICE PLANE — svc get/list rows never carry
   the column; the physical truth still does.
7. LEAF READ IS THE DESIGNED ESCAPE — the raw executor read returns the
   column (censused honestly in the reference contract).
8. AUDIT KEEPS FACT-OF-CHANGE ONLY — insert/update audit deltas carry the
   write-only key as a bare empty object: the change is evidence, the
   values never persist at-rest.
9. AUTHORING VALIDATION — write_mode outside the closed vocabulary is a
   decoration-time error, never a runtime surprise.

Every physical assertion reads raw SQL outside the write path.
"""

import unittest
from uuid import UUID

import py_boilerplate.dal as brick_dal

FIXTURE_DDL = """
CREATE TABLE IF NOT EXISTS py_boilerplate.wmode_items (
  uuid uuid NOT NULL DEFAULT uuidv7() PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by text,
  version bigint NOT NULL DEFAULT 1,
  name varchar(255) NOT NULL,
  codice varchar(255),
  secret_note text
);
CREATE TABLE IF NOT EXISTS py_boilerplate.wmode_items_audit (
  uuid uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  entity_id bigint,
  entity_uuid uuid NOT NULL,
  action text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  changed_by text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  delta jsonb,
  changed_by_name text
);
"""

FIXTURE_DROP = """
DROP TABLE IF EXISTS py_boilerplate.wmode_items_audit;
DROP TABLE IF EXISTS py_boilerplate.wmode_items;
"""


def _declare_entity():
    from primebrick_dal.authoring import Auditable, column, entity, key

    @entity("wmode_items", schema="py_boilerplate", audit_trail=True)
    class WmodeItemEntity(Auditable):
        uuid: UUID = key(pg_type="uuid")
        name: str = column(length=255, nullable=False)
        codice: str | None = column(length=255, nullable=True, write_mode="once")
        secret_note: str | None = column(nullable=True, write_mode="only")

    return WmodeItemEntity.__entity_decl__


def _write_meta(decl):
    from primebrick_dal.executor import write_meta_from_decl

    return write_meta_from_decl(decl)


def _service(decl):
    from primebrick_dal.entity_service import make_entity_service

    meta = {
        "entity": "wmode_item",
        "translation_key": "wmode_item",
        "entities_ns": "py_boilerplate",
        "uid": "uuid",
        "columns": [],
    }
    return make_entity_service(
        brick_dal.dal_pool().raw,
        entity=decl,
        meta=meta,
        actor=lambda: "system:wmode-spec",
    )


def _physical(sql, params=None):
    conn = brick_dal.dal_pool().raw
    cur = conn.cursor()
    cur.execute(sql, params or [])
    rows = cur.fetchall()
    cur.close()
    return rows


class TestWmodeWriteModes(unittest.TestCase):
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
        cur.execute("TRUNCATE py_boilerplate.wmode_items")
        cur.execute("TRUNCATE py_boilerplate.wmode_items_audit")
        conn.commit()
        cur.close()
        self.decl = _declare_entity()
        self.meta = _write_meta(self.decl)

    def _add(self, payload):
        from primebrick_dal.executor import execute_add

        return execute_add(brick_dal.dal_pool().raw, self.meta, dict(payload), "system:wmode-spec")

    def _update(self, payload):
        from primebrick_dal.executor import execute_update

        return execute_update(brick_dal.dal_pool().raw, self.meta, dict(payload), "system:wmode-spec")

    # ── 1. the freeze is absolute ─────────────────────────────────────

    def test_01_frozen_after_create_refused(self):
        row = self._add({"name": "alpha", "codice": "CODE-1"})
        from primebrick_dal.executor import ValidationErrorDal

        with self.assertRaises(ValidationErrorDal) as ctx:
            self._update({"uuid": row["uuid"], "version": row["version"], "codice": "CODE-2"})
        self.assertEqual(
            str(ctx.exception),
            "update: write-once column WmodeItemEntity.codice already holds a value — "
            "the write-once lifecycle is absolute (no correction path)",
        )

    def test_02_same_value_resend_refused(self):
        row = self._add({"name": "alpha", "codice": "CODE-1"})
        from primebrick_dal.executor import ValidationErrorDal

        with self.assertRaises(ValidationErrorDal) as ctx:
            self._update({"uuid": row["uuid"], "version": row["version"], "codice": "CODE-1"})
        self.assertIn("write-once column WmodeItemEntity.codice", str(ctx.exception))

    def test_03_null_out_refused(self):
        row = self._add({"name": "alpha", "codice": "CODE-1"})
        from primebrick_dal.executor import ValidationErrorDal

        with self.assertRaises(ValidationErrorDal):
            self._update({"uuid": row["uuid"], "version": row["version"], "codice": None})

    # ── 2. the until-set lifecycle ────────────────────────────────────

    def test_04_first_set_from_null_allowed(self):
        row = self._add({"name": "alpha"})
        self.assertIsNone(row.get("codice"))
        updated = self._update({"uuid": row["uuid"], "version": row["version"], "codice": "CODE-1"})
        self.assertEqual(updated["codice"], "CODE-1")

    # ── 3. atomicity — the freeze changes nothing ─────────────────────

    def test_05_freeze_atomic_normal_untouched(self):
        row = self._add({"name": "arranged-original", "codice": "FROZEN-1"})
        from primebrick_dal.executor import ValidationErrorDal

        with self.assertRaises(ValidationErrorDal):
            self._update(
                {"uuid": row["uuid"], "version": row["version"], "name": "changed-name", "codice": "FROZEN-2"}
            )
        rows = _physical("SELECT name, codice, version FROM py_boilerplate.wmode_items WHERE uuid = %s", [row["uuid"]])
        self.assertEqual(rows[0], ("arranged-original", "FROZEN-1", 1))

    # ── 4. untouched write-once is free ───────────────────────────────

    def test_06_update_without_key_succeeds(self):
        row = self._add({"name": "alpha", "codice": "CODE-1"})
        updated = self._update({"uuid": row["uuid"], "version": row["version"], "name": "renamed"})
        self.assertEqual(updated["name"], "renamed")
        self.assertEqual(updated["codice"], "CODE-1")

    # ── 5. write-only echo exclusion ──────────────────────────────────

    def test_07_add_echo_excluded_physical_written(self):
        row = self._add({"name": "alpha", "codice": "CODE-1", "secret_note": "echo-hidden-secret"})
        self.assertNotIn("secret_note", row)
        rows = _physical("SELECT secret_note FROM py_boilerplate.wmode_items WHERE uuid = %s", [row["uuid"]])
        self.assertEqual(rows[0][0], "echo-hidden-secret")

    def test_08_update_echo_excluded_physical_written(self):
        row = self._add({"name": "alpha"})
        updated = self._update(
            {"uuid": row["uuid"], "version": row["version"], "secret_note": "after-rotation"}
        )
        self.assertNotIn("secret_note", updated)
        rows = _physical("SELECT secret_note FROM py_boilerplate.wmode_items WHERE uuid = %s", [row["uuid"]])
        self.assertEqual(rows[0][0], "after-rotation")

    # ── 6. never-read at service plane ────────────────────────────────

    def test_09_service_list_and_get_excluded(self):
        row = self._add({"name": "alpha", "secret_note": "svc-hidden"})
        svc = _service(self.decl)
        listing = svc.list({})
        rows_out = listing["rows"] if isinstance(listing, dict) and "rows" in listing else listing
        first = rows_out[0] if isinstance(rows_out, list) else list(rows_out)[0]
        self.assertNotIn("secret_note", first)
        got = svc.get(row["uuid"])
        self.assertNotIn("secret_note", got)

    # ── 7. the designed leaf escape ───────────────────────────────────

    def test_10_leaf_read_returns_by_design(self):
        row = self._add({"name": "alpha", "secret_note": "leaf-visible"})
        from primebrick_dal.executor import execute_find_by_uuid

        found = execute_find_by_uuid(brick_dal.dal_pool().raw, self.meta, row["uuid"])
        self.assertEqual(found.get("secret_note"), "leaf-visible")

    # ── 8. audit fact-of-change, values never persisted ───────────────

    def test_11_audit_insert_fact_without_values(self):
        self._add({"name": "audited", "secret_note": "audit-hidden-secret"})
        rows = _physical(
            "SELECT delta FROM py_boilerplate.wmode_items_audit WHERE action = 'INSERT' ORDER BY changed_at"
        )
        self.assertEqual(len(rows), 1)
        delta = rows[0][0]
        self.assertIn("secret_note", delta)
        self.assertEqual(delta["secret_note"], {})
        self.assertNotIn("audit-hidden-secret", str(delta))

    def test_12_audit_update_fact_without_values(self):
        row = self._add({"name": "arranged-original", "secret_note": "before-rotation"})
        self._update(
            {"uuid": row["uuid"], "version": row["version"], "name": "renamed", "secret_note": "after-rotation"}
        )
        rows = _physical(
            "SELECT delta FROM py_boilerplate.wmode_items_audit WHERE action = 'UPDATE' ORDER BY changed_at"
        )
        self.assertEqual(len(rows), 1)
        delta = rows[0][0]
        self.assertEqual(delta["secret_note"], {})
        self.assertNotIn("after-rotation", str(delta))
        self.assertNotIn("before-rotation", str(delta))

    # ── 9. authoring validation at boot ───────────────────────────────

    def test_13_write_mode_closed_vocabulary(self):
        from primebrick_dal.authoring import Auditable, column, entity, key

        with self.assertRaises(Exception):

            @entity("wmode_bad", schema="py_boilerplate")
            class WmodeBadEntity(Auditable):
                uuid: UUID = key(pg_type="uuid")
                note: str = column(length=255, nullable=False, write_mode="sometimes")


if __name__ == "__main__":
    unittest.main()
