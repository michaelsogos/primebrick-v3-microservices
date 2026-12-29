"""W-PURGE.1 spec — the purge plane end-user contract, measured before the
implementation exists (RED). The end-user of this plane is the PLATFORM-
INTERNAL caller (retention sweeps, config batch writes, erasure machinery):
never the wire — the reference exposes no purge route for test_item and the
python pilot conforms exactly.

The contract being measured (mirror of the reference semantics):
1. purge single PHYSICALLY removes the row — a soft delete leaves an
   invisible row; a purge leaves no bytes in the table at all.
2. purging a secured row shreds its encryption key in the SAME atomic
   statement — crypto_keys carries wrapped_dek NULL + destroyed_at; the
   ciphertext that survives anywhere is undecryptable by construction.
3. version guard: a stale version refuses the purge typed (ERR01) and the
   row survives physically untouched.
4. anti-orphan on purge: purging a vocabulary row that an active graph
   path answers with is refused ERR14 — the W-RSN.2 ledgered frontier
   closes here (purge was the missing guard plane).
5. bulk_purge physically removes many rows atomically — temp-table
   all-or-nothing exactly like its soft twin.
6. bulk version race: one stale version poisons the WHOLE batch — the
   valid rows survive physically, nothing is partially purged.
7. events: purge fires a thin event on the live bus (subject carries
   purge), bulk_purge fires batch-correlated siblings — internal writes
   are never silent.
8. empty batch is a no-op {received:0, affected:0} — never an error.

Runs against the dev database through the in-process brick boot (the
canonical DX-spec shape) — teardown removes every seed it made.
"""

import asyncio
import threading
import time
import unittest

import py_boilerplate.dal as brick_dal
from py_boilerplate.service_routes import build_route_handler

SUFFIX = f"pg{int(time.time() * 1000) % 10_000_000}"
NATS_URL = "nats://primebrick-nats:4222"


def _free_port():
    import socket

    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


class TestPurgePlane(unittest.TestCase):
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
                service_name="purgespec",
                route_handler=build_route_handler(),
                internal_provenance="off",
            )

        cls.server = cls.loop.run_until_complete(boot())
        cls._thread = threading.Thread(target=cls.loop.run_forever, daemon=True)
        cls._thread.start()

    @classmethod
    def tearDownClass(cls):
        # shared-surface discipline: every seed this spec made leaves — the
        # rows are purgeable exactly because this plane exists. Reason-graph
        # seeds are configuration: they leave too (vocab + graph tables).
        try:
            conn = brick_dal.dal_pool().raw
            cur = conn.cursor()
            cur.execute("DELETE FROM py_boilerplate.test_items WHERE name LIKE %s", (f"pg%-{SUFFIX}",))
            cur.execute(
                "DELETE FROM py_boilerplate.test_items_deleted_at_reason_graphs WHERE code LIKE %s",
                (f"gpg{SUFFIX}%",),
            )
            cur.execute(
                "DELETE FROM py_boilerplate.test_items_deleted_at_reasons WHERE code LIKE %s",
                (f"pg{SUFFIX}%",),
            )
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

    def _create(self, tag, extra=None):
        entity = {"name": f"pg-{tag}-{SUFFIX}", **(extra or {})}
        row = self._svc().create(entity)
        self.assertIsNotNone(row, f"seed create {tag} failed")
        return row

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

    def _assert_err01(self, exc, label):
        """Typed ERR01 surfaces two ways depending on the raise path: the
        bulk pg_raise carries the code inside the message text; the single
        DO-RAISE carries it as the postgres SQLSTATE attribute — both are
        the same typed contract, the assertion reads both channels."""
        blob = str(exc) + "|" + str(getattr(exc, "sqlstate", "") or "")
        self.assertIn("ERR01", blob, f"{label} — got: {str(exc)[:200]}")

    def _physical_count(self, uuid):
        return self._db("SELECT count(*) FROM py_boilerplate.test_items WHERE uuid = %s", (uuid,))[0][0]

    # ── 1. purge single: physical removal ─────────────────────────────────

    def test_01_purge_single_physically_removes_row(self):
        row = self._create("single")
        uuid = row["uuid"]
        self.assertEqual(self._physical_count(uuid), 1, "seed must physically exist")
        result = self._svc().purge(uuid, row["version"])
        self.assertIsNotNone(result, "purge must return the departed row dto")
        self.assertEqual(
            self._physical_count(uuid), 0,
            "purge leaves NO bytes in the table — the soft-delete invisible-row semantics do not apply here",
        )

    # ── 2. FLE shred: the key dies in the same atomic statement ───────────

    def test_02_purge_secured_row_shreds_key_atomically(self):
        row = self._create("secured", extra={"secret_note": f"topsecret-{SUFFIX}"})
        uuid = row["uuid"]
        keys_before = self._db(
            "SELECT wrapped_dek IS NULL, destroyed_at FROM py_boilerplate.crypto_keys WHERE subject_id = %s",
            (str(uuid),),
        )
        self.assertTrue(len(keys_before) > 0, "a secured write must have minted a key subject")
        self.assertIsNone(keys_before[0][1], "the key starts alive")
        self._svc().purge(uuid, row["version"])
        keys_after = self._db(
            "SELECT wrapped_dek, destroyed_at FROM py_boilerplate.crypto_keys WHERE subject_id = %s",
            (str(uuid),),
        )
        self.assertTrue(len(keys_after) > 0, "the key row remains as tombstone evidence")
        self.assertIsNone(keys_after[0][0], "shred: wrapped_dek is NULL — the ciphertext is undecryptable")
        self.assertIsNotNone(keys_after[0][1], "shred: destroyed_at is stamped")

    # ── 3. version guard ──────────────────────────────────────────────────

    def test_03_stale_version_refuses_typed_row_survives(self):
        row = self._create("ver")
        uuid = row["uuid"]
        with self.assertRaises(Exception) as ctx:
            self._svc().purge(uuid, int(row["version"]) + 5)
        self._assert_err01(ctx.exception, "stale version must refuse typed ERR01")
        self.assertEqual(self._physical_count(uuid), 1, "the row survives physically")

    # ── 4. anti-orphan on purge — the W-RSN.2 frontier closes ─────────────

    def test_04_anti_orphan_blocks_purge_of_mandated_reason(self):
        vocab_code = f"pg{SUFFIX}"
        graph_code = f"gpg{SUFFIX}"
        self._db(
            "INSERT INTO py_boilerplate.test_items_deleted_at_reasons (code, label_key, sort)"
            " VALUES (%s, %s, 10)",
            (vocab_code, f"label_{vocab_code}"),
        )
        vocab_uuid = self._db(
            "SELECT uuid FROM py_boilerplate.test_items_deleted_at_reasons WHERE code = %s",
            (vocab_code,),
        )[0][0]
        self._db(
            "INSERT INTO py_boilerplate.test_items_deleted_at_reason_graphs (code, condition, value, sort)"
            " VALUES (%s, NULL, %s, 10)",
            (graph_code, '{"kind": "fixed", "reason": "%s"}' % vocab_uuid),
        )
        # purging THE vocabulary row the mandate answers with must refuse ERR14 —
        # the invocation rides the companion's own governed composition (the
        # internal-caller surface, exactly what the router consumes).
        from py_boilerplate.reason_companions import (
            REASON_COMPANION_BINDINGS,
            CompanionEntityService,
        )
        from primebrick_dal.reason_companions import companion_meta

        binding = REASON_COMPANION_BINDINGS[0]
        vocab_svc = CompanionEntityService(
            binding.vocab_decl,
            companion_meta("py_boilerplate", binding.vocab_entity_name, binding.vocab_decl, "vocab"),
            binding.vocab_entity_name,
        )._entity_service()
        with self.assertRaises(Exception) as ctx:
            vocab_svc.purge(str(vocab_uuid), 1)
        blob = str(ctx.exception) + "|" + str(getattr(ctx.exception, "code", "") or "")
        self.assertIn("ERR14", blob, "anti-orphan must guard purge exactly like delete")
        surviving = self._db(
            "SELECT count(*) FROM py_boilerplate.test_items_deleted_at_reasons WHERE uuid = %s",
            (vocab_uuid,),
        )[0][0]
        self.assertEqual(surviving, 1, "the mandated reason row survives physically")

    # ── 5. bulk purge: atomic multi-row physical removal ──────────────────

    def test_05_bulk_purge_physically_removes_batch(self):
        rows = [self._create(f"b{i}") for i in range(3)]
        items = [{"uuid": str(r["uuid"]), "version": r["version"]} for r in rows]
        result = self._svc().bulk_purge(items)
        self.assertEqual(result.get("received"), 3)
        self.assertEqual(result.get("affected"), 3)
        for r in rows:
            self.assertEqual(
                self._physical_count(r["uuid"]), 0,
                f"row {r['uuid']} must be physically gone",
            )

    # ── 6. bulk all-or-nothing on version race ────────────────────────────

    def test_06_bulk_stale_version_poisons_whole_batch(self):
        rows = [self._create(f"bx{i}") for i in range(3)]
        items = [{"uuid": str(r["uuid"]), "version": r["version"]} for r in rows]
        items[1]["version"] = int(items[1]["version"]) + 7  # poisoned
        with self.assertRaises(Exception) as ctx:
            self._svc().bulk_purge(items)
        self._assert_err01(ctx.exception, "the version race must surface typed ERR01, never a bare failure")
        for r in rows:
            self.assertEqual(
                self._physical_count(r["uuid"]), 1,
                "no partial purge: every row of the poisoned batch survives physically",
            )

    # ── 7. events on the live bus ─────────────────────────────────────────

    def test_07_purge_fires_thin_event_on_bus(self):
        row = self._create("evt")
        uuid = str(row["uuid"])
        before = time.time()
        self._svc().purge(row["uuid"], row["version"])
        # the action lives in the sealed payload, never in the subject —
        # unseal through the production vault machinery (consumer truth).
        # Events are fire-and-forget: the create sibling can land LATE on the
        # same per-uuid subject, so ordering is meaningless — poll until a
        # payload with action purge shows up (or the window closes).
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

        actions = []
        deadline = time.time() + 8
        while time.time() < deadline:
            found = [(s, d) for (s, d, t) in self.__class__.collected if t >= before and s.endswith(f".{uuid}")]
            actions = []
            for _s, raw_bytes in found:
                try:
                    fut = asyncio.run_coroutine_threadsafe(open_it(raw_bytes), self.__class__.loop)
                    opened = fut.result(timeout=10)
                    actions.append(((opened.payload or {}).get("event") or {}).get("action"))
                except Exception:
                    actions.append("<unseal-error>")
            if "purge" in actions:
                break
            time.sleep(0.15)
        self.assertIn("purge", actions, f"a purge write is never silent — actions seen on the row subject: {actions}")

    # ── 8. empty batch no-op ──────────────────────────────────────────────

    def test_08_empty_batch_noop(self):
        result = self._svc().bulk_purge([])
        self.assertEqual(result, {"received": 0, "affected": 0})


if __name__ == "__main__":
    unittest.main()
