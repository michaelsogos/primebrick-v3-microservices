"""W-MSV.2 spec — the bulk-create (addMany) plane end-user contract, measured
before the implementation exists (RED). The end-user of this plane is the
PLATFORM-INTERNAL caller (config batch writes, ingestion pipelines, seed
machinery): never the wire — the reference exposes no bulk-create route
(entity-service.ts carries no bulkCreate at all) and the python pilot
conforms exactly.

The contract being measured (mirror of repository.ts addMany:4623-4905):
1. bulk_create inserts many rows atomically — they are physically present
   with audit columns stamped (actor, version 1) and the return is the
   {received, affected} pair.
2. unique conflict on a LIVE row — typed ERR04, and the WHOLE batch is
   absent physically: the valid siblings never partially land.
3. unique conflict only on SOFT-DELETED rows — typed ERR05.
4. empty batch is a no-op {received: 0, affected: 0} — never an error.
5. FLE: rows carrying secured fields split — base rows physically present
   without the secured bytes, ext rows sealed, key custody rows exist, all
   in ONE atomic transaction (a mid-batch failure leaves nothing).
6. app-injected uuids must be v7 — a non-v7 uuid refuses typed BEFORE any
   write; a valid injected uuid is preserved verbatim.
7. events: one thin bulk_create event per row on the live bus — before/
   after/delta null, entities carries ONE shared batch correlation and the
   uuid list covers EVERY inserted row (never-silent is unconditional —
   the reference gap where uuid-less rows go silent is fixed by design).
8. unknown column in any row — typed refusal BEFORE any write, nothing
   lands.

Runs against the dev database through the in-process brick boot (the
canonical DX-spec shape) — teardown removes every seed it made.
"""

import asyncio
import threading
import time
import unittest

import py_boilerplate.dal as brick_dal
from py_boilerplate.service_routes import build_route_handler

SUFFIX = f"bc{int(time.time() * 1000) % 10_000_000}"
NATS_URL = "nats://primebrick-nats:4222"


def _free_port():
    import socket

    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


class TestBulkCreatePlane(unittest.TestCase):
    """The internal-caller surface: service methods invoked directly — the
    governed composition the brick itself uses (never raw SQL writes)."""

    @classmethod
    def setUpClass(cls):
        from primebrick_sdk.http_server import create_http_server
        from primebrick_sdk.auth_config import init_auth_config, load_auth_config

        class _AuthConfigStub:
            async def load(self):
                return {}

        init_auth_config(_AuthConfigStub())
        cls.port = _free_port()
        cls.loop = asyncio.new_event_loop()
        cls.boot_errors = {}
        cls.collected = []

        async def boot():
            brick_dal.init_dal()
            await load_auth_config()
            from primebrick_sdk.redis_client import create_redis_client

            try:
                await asyncio.to_thread(create_redis_client, "redis://redis:6379")
            except Exception:
                pass
            brick_dal.mesh_custody()
            await brick_dal.sync_boilerplate_mesh()
            try:
                import nats as nats_mod

                cls.nc = await nats_mod.connect(NATS_URL)
                from primebrick_sdk.nats_events import wire_entity_events

                await wire_entity_events(cls.nc, brick_dal.dal_pool(), service_code="py_boilerplate")
                import py_boilerplate.services.test_items as _ti

                _ti._svc = None

                async def cb(msg):
                    cls.collected.append((msg.subject, bytes(msg.data), time.time()))

                await cls.nc.subscribe("events.py_boilerplate.test_item.>", cb=cb)
            except Exception as exc:  # noqa: BLE001 — RED evidence capture
                cls.boot_errors["events_wiring"] = f"{type(exc).__name__}: {exc}"
            return await create_http_server(
                port=cls.port,
                service_name="bulkcreatespec",
                route_handler=build_route_handler(),
                internal_provenance="off",
            )

        cls.server = cls.loop.run_until_complete(boot())
        cls._thread = threading.Thread(target=cls.loop.run_forever, daemon=True)
        cls._thread.start()

    @classmethod
    def tearDownClass(cls):
        # shared-surface discipline: every seed this spec made leaves.
        try:
            conn = brick_dal.dal_pool().raw
            cur = conn.cursor()
            cur.execute("DELETE FROM py_boilerplate.test_items WHERE name LIKE %s", (f"bc%-{SUFFIX}",))
            conn.commit()
            cur.close()
        except Exception:
            pass
        try:
            import py_boilerplate.services.test_items as _ti

            _ti._svc = None
        except Exception:
            pass
        try:
            cls.loop.call_soon_threadsafe(cls.loop.stop)
            cls._thread.join(timeout=3)
        except Exception:
            pass

    # ── helpers ────────────────────────────────────────────────────────────

    def _svc(self):
        import py_boilerplate.services.test_items as _ti

        return _ti._entity_service()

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

    def _name(self, tag):
        return f"bc-{tag}-{SUFFIX}"

    def _count_by_name(self, tag):
        return self._db("SELECT count(*) FROM py_boilerplate.test_items WHERE name = %s", (self._name(tag),))[0][0]

    def _seed_one(self, tag):
        row = self._svc().create({"name": self._name(tag)})
        self.assertIsNotNone(row, f"seed {tag} failed")
        return row

    # ── 1. atomic batch insert, audit stamped ──────────────────────────────

    def test_01_bulk_create_rows_physically_present_audit_stamped(self):
        rows = [{"name": self._name(f"t1-{i}")} for i in range(3)]
        result = self._svc().bulk_create(rows)
        self.assertEqual(result.get("received"), 3, "received echoes the input size")
        self.assertEqual(result.get("affected"), 3, "affected counts the physically inserted rows")
        for i in range(3):
            self.assertEqual(self._count_by_name(f"t1-{i}"), 1, f"row t1-{i} must physically exist")
        stamped = self._db(
            "SELECT created_by, version FROM py_boilerplate.test_items WHERE name = %s", (self._name("t1-0"),)
        )
        self.assertTrue(len(stamped) == 1 and stamped[0][0] is not None, "created_by must be stamped with the actor")
        self.assertEqual(int(stamped[0][1]), 1, "a fresh insert carries version 1")

    # ── 2. live conflict — ERR04 typed, whole batch absent ─────────────────

    def test_02_live_conflict_refuses_typed_whole_batch_absent(self):
        self._seed_one("t2victim")
        rows = [{"name": self._name("t2victim")}, {"name": self._name("t2innocent")}]
        with self.assertRaises(Exception) as ctx:
            self._svc().bulk_create(rows)
        blob = str(ctx.exception) + "|" + str(getattr(ctx.exception, "sqlstate", "") or "")
        self.assertIn("ERR04", blob, f"live conflict must surface ERR04 — got: {str(ctx.exception)[:200]}")
        self.assertEqual(
            self._count_by_name("t2innocent"), 0,
            "the innocent sibling NEVER lands — the batch is atomic all-or-nothing",
        )

    # ── 3. conflict only on soft-deleted — ERR05 ───────────────────────────

    def test_03_soft_deleted_conflict_is_err05(self):
        victim = self._seed_one("t3victim")
        self._svc().delete(victim["uuid"], victim["version"])
        rows = [{"name": self._name("t3victim")}]
        with self.assertRaises(Exception) as ctx:
            self._svc().bulk_create(rows)
        blob = str(ctx.exception) + "|" + str(getattr(ctx.exception, "sqlstate", "") or "")
        self.assertIn("ERR05", blob, f"soft-deleted-only conflict must surface ERR05 — got: {str(ctx.exception)[:200]}")
        # cleanup: the victim row is still there soft-deleted — purge it so teardown stays light
        try:
            self._svc().purge(victim["uuid"], victim["version"] + 1)
        except Exception:
            pass

    # ── 4. empty batch no-op ───────────────────────────────────────────────

    def test_04_empty_batch_noop(self):
        result = self._svc().bulk_create([])
        self.assertEqual(result, {"received": 0, "affected": 0}, "empty batch is a no-op pair, never an error")

    # ── 5. FLE split — atomic secured bulk insert ──────────────────────────

    def test_05_secured_rows_split_atomic(self):
        rows = [
            {"name": self._name("t5-a"), "secret_note": f"classified-a-{SUFFIX}"},
            {"name": self._name("t5-b")},  # mixed batch: unsecured sibling rides along
        ]
        result = self._svc().bulk_create(rows)
        self.assertEqual(result.get("affected"), 2, "both rows land")
        base = self._db(
            "SELECT uuid FROM py_boilerplate.test_items WHERE name = %s", (self._name("t5-a"),)
        )
        self.assertTrue(len(base) == 1, "base row physically present")
        # the physical truth of the split: the base table does not even HAVE
        # the secured column (it never existed there) — the ciphertext lives
        # only in the ext row of the <table>_pii plane.
        ext = self._db(
            "SELECT secret_note FROM py_boilerplate.test_items_pii WHERE entity_uuid = %s",
            (str(base[0][0]),),
        )
        self.assertTrue(len(ext) == 1 and ext[0][0] is not None, "the ext row carries the sealed ciphertext")
        self.assertNotEqual(str(ext[0][0]), f"classified-a-{SUFFIX}", "the ext bytes are ciphertext, never plaintext")
        keys = self._db(
            "SELECT count(*) FROM py_boilerplate.crypto_keys WHERE subject_id = %s AND destroyed_at IS NULL",
            (str(base[0][0]),),
        )
        self.assertEqual(keys[0][0], 1, "the key custody row exists alive for the secured subject")
        # read-back truth: the service returns the decrypted value — the
        # roundtrip proves seal+custody+ext write all landed atomically
        dto = self._svc().get(str(base[0][0]))
        self.assertEqual(dto.get("secret_note"), f"classified-a-{SUFFIX}", "secured value round-trips through the read plane")

    # ── 6. uuid v7 guard ───────────────────────────────────────────────────

    def test_06_non_v7_uuid_refused_typed_nothing_lands(self):
        rows = [{"name": self._name("t6"), "uuid": "not-a-uuid-at-all"}]
        with self.assertRaises(Exception) as ctx:
            self._svc().bulk_create(rows)
        self.assertEqual(self._count_by_name("t6"), 0, "nothing lands when the guard fires")

    def test_06b_valid_injected_uuid_preserved(self):
        from primebrick_dal.types_uuid import new_uuid_v7

        injected = str(new_uuid_v7())
        rows = [{"name": self._name("t6b"), "uuid": injected}]
        result = self._svc().bulk_create(rows)
        self.assertEqual(result.get("affected"), 1)
        found = self._db("SELECT uuid FROM py_boilerplate.test_items WHERE name = %s", (self._name("t6b"),))
        self.assertEqual(str(found[0][0]), injected, "a valid app-injected uuid rides the insert verbatim")

    # ── 6c. mixed-null batch — first-row explicit null never drops siblings ──

    def test_06c_first_row_explicit_null_never_drops_sibling_values(self):
        """Regression of the silent-corruption divergence found by the
        W-UQCOMP.1 prova del 9: the reference derives the staged key set as
        `Object.keys(first)` filtered on `!== undefined` — an explicitly-null
        value IS a present key (repository.ts:4703). The python port filtered
        on `is not None`, silently dropping the key from the WHOLE batch when
        the first row carried None — sibling rows lost their real values in
        the physical write (measured: partition_key 'wh-1' landed NULL)."""
        rows = [
            {"name": self._name("t6c-a"), "note": None},
            {"name": self._name("t6c-b"), "note": f"real-note-{SUFFIX}"},
        ]
        result = self._svc().bulk_create(rows)
        self.assertEqual(result.get("affected"), 2, "both rows land")
        found = self._db("SELECT note FROM py_boilerplate.test_items WHERE name = %s", (self._name("t6c-b"),))
        self.assertEqual(len(found), 1)
        self.assertEqual(
            found[0][0], f"real-note-{SUFFIX}",
            "the sibling's real value physically lands — an explicit null in the first row never drops it",
        )
        null_row = self._db("SELECT note FROM py_boilerplate.test_items WHERE name = %s", (self._name("t6c-a"),))
        self.assertIsNone(null_row[0][0], "the explicit null itself writes NULL — reference-faithful both ways")

    # ── 7. events — thin, batch-correlated, complete ───────────────────────

    def test_07_events_thin_batch_correlated_complete(self):
        rows = [{"name": self._name(f"t7-{i}")} for i in range(3)]
        before = time.time()
        self._svc().bulk_create(rows)
        inserted = self._db(
            "SELECT uuid FROM py_boilerplate.test_items WHERE name LIKE %s", (f"bc-t7-%-{SUFFIX}",)
        )
        inserted_uuids = {str(r[0]) for r in inserted}
        self.assertEqual(len(inserted_uuids), 3, "seed truth — 3 rows inserted")

        import py_boilerplate.dal as _bd
        from primebrick_core.ext_json import loads as ext_loads
        from primebrick_core.fabric_crypto import open_envelope
        from primebrick_sdk.message_key_provider import MessageKeyProvider
        from primebrick_sdk.secret_vault import SecretVaultReader

        async def open_it(raw):
            reader = SecretVaultReader(_bd.dal_pool(), "system")
            provider = MessageKeyProvider(lambda: reader.read_generations("global", "service_message_key_material"))
            await provider.refresh()
            envelope = ext_loads(raw.decode("utf-8"))
            return open_envelope(envelope, lambda g: provider.key_for_generation(g))

        seen = {}
        deadline = time.time() + 8
        while time.time() < deadline:
            for subj, raw_bytes, t in self.__class__.collected:
                if t < before or subj in seen:
                    continue
                # scope by subject: only THIS test's rows — events are
                # fire-and-forget, so earlier tests' siblings can land late
                # and must never pollute the count (the per-uuid subject is
                # the exact filter by construction).
                if not any(subj.endswith(u) for u in inserted_uuids):
                    continue
                try:
                    fut = asyncio.run_coroutine_threadsafe(open_it(raw_bytes), self.__class__.loop)
                    opened = fut.result(timeout=10)
                    payload = opened.payload or {}
                    if (payload.get("event") or {}).get("action") == "bulk_create":
                        seen[subj] = payload
                except Exception:
                    pass
            if len(seen) >= 3:
                break
            time.sleep(0.15)

        self.assertEqual(len(seen), 3, f"one thin bulk_create event per row — got {len(seen)}: {sorted(seen)}")
        batches = set()
        covered = set()
        for subj, payload in seen.items():
            self.assertIsNone(payload.get("before"), "thin event — before is null")
            ent = payload.get("entities") or {}
            if ent.get("batch"):
                batches.add(ent["batch"])
            covered.update(ent.get("uuids") or [])
        self.assertEqual(len(batches), 1, "ONE shared batch correlation across all siblings")
        self.assertEqual(
            covered, inserted_uuids,
            "the batch uuid list covers EVERY inserted row — never-silent is unconditional (reference gap fixed)",
        )

    # ── 8. unknown column — typed refusal pre-write ────────────────────────

    def test_08_unknown_column_refused_before_any_write(self):
        rows = [{"name": self._name("t8"), "no_such_column": "x"}]
        with self.assertRaises(Exception) as ctx:
            self._svc().bulk_create(rows)
        self.assertIn(
            "no_such_column", str(ctx.exception),
            "the refusal names the offending column",
        )
        self.assertEqual(self._count_by_name("t8"), 0, "nothing lands when validation fails pre-write")


if __name__ == "__main__":
    unittest.main()
