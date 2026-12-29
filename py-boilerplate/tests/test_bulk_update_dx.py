"""W-EV.3c spec — bulk update end-user framed: one shared edit, many rows,
atomic and honest — including the encrypted ones.

What this is about, end-user framed: the user selects many rows and applies
ONE shared edit to all of them (the wire contract: items carry the
identities, `set` carries the shared values). The reference contract: the
operation is ATOMIC — every row lands or none does — guarded per row by
the caller-observed version, reported exactly, and propagated through thin
batch-correlated events. The crown jewel: the edit may touch ENCRYPTED
columns — the reference reseals every row's protected values inside the
same transaction, and the search index must answer the NEW plaintext and
never the old. Python before this wave: the route EXISTS already
(permission-inherited registration) but the service method behind it does
not — every call crashes. Nothing mocked: real HTTP wire, real database,
real bus.

Contract measured:
1. happy path — 3 rows, one shared {note} edit: 200 {received:3,
   affected:3}, every row carries the new value, version+1 exactly once;
2. events — one thin bulk_update event per row, before/after/delta null,
   entities.batch shared, entities.uuids the full outcome;
3. FLE — a shared edit touching secret_code: the NEW plaintext answers the
   hot query, the OLD plaintext never does, the base row carries no
   plaintext at rest (the ciphertext lives in the ext table — resealed);
4. stale version — one wrong version refuses the WHOLE batch 409 ERR01 —
   even the valid rows keep their old values;
5. vanished row — typed refusal;
6. wire cap — 101 items refused 400 before touching the database;
7. allowlist — a `set` touching a managed/immutable column refuses 400
   with the exact contract message;
8. atomicity under mixed write — a batch editing BOTH a base column and a
   secured column rolls back the base edit too when the batch refuses:
   no half-written rows, ever.
"""

import asyncio
import json
import sys
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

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

from primebrick_sdk.http_server import create_http_server  # noqa: E402

SUFFIX = f"bu{int(time.time() * 1000) % 10_000_000}"
NATS_URL = "nats://primebrick-nats:4222"


def _free_port():
    import socket

    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _request(port, method, path, body=None):
    url = f"http://127.0.0.1:{port}{path}"
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("x-user-id", "00000000-0000-0000-0000-0000000000aa")
    req.add_header("x-user-permissions", "_authenticated_user,_authenticated_admin")
    req.add_header("x-user-is-admin", "true")
    if data is not None:
        req.add_header("content-type", "application/json")
    try:
        with urllib.request.urlopen(req) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as exc:
        try:
            return exc.code, json.loads(exc.read().decode())
        except Exception:
            return exc.code, {}


def _hot_query(port, needle):
    path = "/api/v1/entities/test_item/list?" + urllib.parse.urlencode(
        {"filters[0][field]": "secret_code", "filters[0][op]": "=", "filters[0][value]": needle}
    )
    status, body = _request(port, "GET", path)
    if status != 200:
        return None
    return [r.get("uuid") for r in body.get("rows", [])]


def _db_row(uuid):
    import os

    import psycopg

    conn = psycopg.connect(
        os.environ.get("DATABASE_URL", "postgresql://primebrick:primebrick_dev@postgres:5432/primebrick"),
        autocommit=True,
    )
    cur = conn.execute("SELECT note, enabled, version FROM py_boilerplate.test_items WHERE uuid = %s", [uuid])
    rec = cur.fetchone()
    conn.close()
    return rec


class TestBulkUpdate(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import py_boilerplate.dal as brick_dal
        from py_boilerplate.service_routes import build_route_handler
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
                # the emission port identity changes at wiring time — drop the
                # memoized service composition so the next use reconstructs
                # with the LIVE port (see the events spec for the full note).
                import py_boilerplate.services.test_items as _ti

                _ti._svc = None

                async def cb(msg):
                    cls.collected.append((msg.subject, bytes(msg.data), time.time()))

                await cls.nc.subscribe("events.py_boilerplate.test_item.>", cb=cb)
            except Exception as exc:  # noqa: BLE001 — RED evidence capture
                cls.boot_errors["events_wiring"] = f"{type(exc).__name__}: {exc}"
            return await create_http_server(
                port=cls.port,
                service_name="bulkupdatespec",
                route_handler=build_route_handler(),
                internal_provenance="off",
            )

        cls.server = cls.loop.run_until_complete(boot())
        cls._thread = threading.Thread(target=cls.loop.run_forever, daemon=True)
        cls._thread.start()

    @classmethod
    def tearDownClass(cls):
        try:
            import py_boilerplate.services.test_items as _ti

            _ti._svc = None  # unpin the port this spec's boot captured
        except Exception:
            pass
        try:
            cls.loop.call_soon_threadsafe(cls.loop.stop)
            cls._thread.join(timeout=3)
        except Exception:
            pass

    # ── helpers ────────────────────────────────────────────────────────────

    def _create(self, tag, extra=None):
        entity = {"name": f"bu-{tag}-{SUFFIX}", **(extra or {})}
        status, body = _request(self.port, "POST", "/api/v1/entities/test_item", {"entity": entity})
        if status != 201:
            return None
        return body.get("entity", body)

    def _fresh_rows(self, tag, n=3, extra=None):
        rows = []
        for i in range(n):
            row = self._create(f"{tag}{i}", extra)
            self.assertIsNotNone(row, f"seed create {tag}{i} failed")
            rows.append(row)
        return rows

    def _bulk_update(self, rows, setobj):
        items = [{"uuid": r["uuid"], "version": r["version"]} for r in rows]
        return _request(self.port, "POST", "/api/v1/entities/test_item/bulk-update", {"items": items, "set": setobj})

    def _unseal_events(self, since):
        import py_boilerplate.dal as brick_dal
        from primebrick_core.ext_json import loads as ext_loads
        from primebrick_core.fabric_crypto import open_envelope
        from primebrick_sdk.message_key_provider import MessageKeyProvider
        from primebrick_sdk.secret_vault import SecretVaultReader

        async def open_one(raw):
            reader = SecretVaultReader(brick_dal.dal_pool(), "system")
            provider = MessageKeyProvider(lambda: reader.read_generations("global", "service_message_key_material"))
            await provider.refresh()
            envelope = ext_loads(raw.decode("utf-8"))
            opened = open_envelope(envelope, lambda g: provider.key_for_generation(g))
            return opened.payload

        out = []
        for subject, data, ts in self.collected:
            if ts < since:
                continue
            try:
                fut = asyncio.run_coroutine_threadsafe(open_one(bytes(data)), self.loop)
                payload = fut.result(timeout=10)
            except Exception:
                continue
            if isinstance(payload, dict) and isinstance(payload.get("event"), dict):
                out.append((subject, payload))
        return out

    # ── 1. happy path — atomic shared edit ─────────────────────────────────

    def test_01_happy_path_atomic(self):
        rows = self._fresh_rows("hp")
        marker = f"bu-shared-note-{SUFFIX}"
        st, body = self._bulk_update(rows, {"note": marker})
        self.assertEqual(st, 200, f"bulk-update refused the happy path: {st} {json.dumps(body)[:300]}")
        self.assertEqual(body.get("received"), 3, f"received shape: {json.dumps(body)[:200]}")
        self.assertEqual(body.get("affected"), 3, f"affected shape: {json.dumps(body)[:200]}")
        for r in rows:
            rec = _db_row(r["uuid"])
            self.assertIsNotNone(rec, f"row {r['uuid']} missing")
            self.assertEqual(rec[0], marker, "the shared edit must land on every row")
            self.assertEqual(rec[2], r["version"] + 1, "version must increment exactly once")

    # ── 2. thin events with batch correlation ──────────────────────────────

    def test_02_thin_events_batch_correlation(self):
        rows = self._fresh_rows("ev")
        since = time.time()
        st, body = self._bulk_update(rows, {"note": f"bu-ev-{SUFFIX}"})
        self.assertEqual(st, 200, f"bulk-update failed: {st} {json.dumps(body)[:200]}")
        time.sleep(1.5)
        events = [
            (subj, p) for subj, p in self._unseal_events(since)
            if p["event"].get("action") == "bulk_update" and p["event"].get("uuid") in {r["uuid"] for r in rows}
        ]
        self.assertEqual(len(events), 3, f"expected exactly 3 thin bulk_update events, got {len(events)}")
        batches = set()
        uuid_sets = set()
        for subj, p in events:
            diff = p.get("entity_diff") or {}
            self.assertIsNone(diff.get("before"), "thin event must carry before=null")
            self.assertIsNone(diff.get("after"), "thin event must carry after=null")
            self.assertIsNone(diff.get("delta"), "thin event must carry delta=null")
            ent = p.get("entities") or {}
            self.assertIn("batch", ent, "entities.batch missing — no batch correlation")
            batches.add(ent["batch"])
            uuid_sets.add(tuple(sorted(ent.get("uuids") or [])))
        self.assertEqual(len(batches), 1, f"sibling events must share one batch id, got {len(batches)}")
        self.assertEqual(len(uuid_sets), 1, "every member event must carry the same full outcome uuid list")
        self.assertEqual(set(uuid_sets.pop()), {r["uuid"] for r in rows})

    # ── 3. FLE — the encrypted shared edit reseals and re-indexes ──────────

    def test_03_fle_secured_edit(self):
        old_needle = f"bu-old-{SUFFIX}"
        new_needle = f"bu-new-{SUFFIX}"
        rows = self._fresh_rows("fle", n=2, extra={"secret_code": old_needle, "secret_note": f"bu-note-{SUFFIX}"})
        # baseline: the old plaintext answers hot queries
        uuids = {r["uuid"] for r in rows}
        deadline = time.time() + 8
        while time.time() < deadline:
            hot = _hot_query(self.port, old_needle) or []
            if uuids.issubset(set(hot)):
                break
            time.sleep(0.3)
        self.assertTrue(uuids.issubset(set(_hot_query(self.port, old_needle) or [])), "baseline: old plaintext must be hot-queryable")
        st, body = self._bulk_update(rows, {"secret_code": new_needle})
        self.assertEqual(st, 200, f"FLE bulk-update refused: {st} {json.dumps(body)[:300]}")
        # the NEW plaintext answers; the OLD one never does again
        deadline = time.time() + 8
        new_hot = False
        while time.time() < deadline:
            hot = _hot_query(self.port, new_needle) or []
            if uuids.issubset(set(hot)):
                new_hot = True
                break
            time.sleep(0.3)
        self.assertTrue(new_hot, "the NEW plaintext must answer hot queries — the reseal must re-index")
        deadline = time.time() + 8
        old_gone = False
        while time.time() < deadline:
            hot = _hot_query(self.port, old_needle)
            if hot == []:
                old_gone = True
                break
            time.sleep(0.3)
        self.assertTrue(old_gone, "the OLD plaintext must NEVER answer again — stale index entries are lies")
        # no plaintext at rest anywhere: born-secured columns never exist in
        # the base table at all — the ext table carries ciphertext only.
        import os
        import psycopg
        conn = psycopg.connect(os.environ.get("DATABASE_URL", "postgresql://primebrick:primebrick_dev@postgres:5432/primebrick"), autocommit=True)
        cur = conn.execute("SELECT secret_code FROM py_boilerplate.test_items_pii WHERE entity_uuid = %s", [rows[0]["uuid"]])
        ext_val = cur.fetchone()
        conn.close()
        self.assertIsNotNone(ext_val, "the ext row must exist after the reseal")
        self.assertNotIn(new_needle, str(ext_val[0]), "plaintext must never sit at rest — ciphertext only")
        self.assertNotIn(old_needle, str(ext_val[0]), "old plaintext must never sit at rest either")

    # ── 4. stale version — all-or-nothing ──────────────────────────────────

    def test_04_stale_version_all_or_nothing(self):
        rows = self._fresh_rows("st")
        items = [{"uuid": r["uuid"], "version": r["version"]} for r in rows]
        items[1] = {**items[1], "version": items[1]["version"] + 99}
        st, body = _request(self.port, "POST", "/api/v1/entities/test_item/bulk-update", {"items": items, "set": {"note": f"bu-stale-{SUFFIX}"}})
        self.assertEqual(st, 409, f"stale version must refuse 409, got {st} {json.dumps(body)[:300]}")
        self.assertIn("ERR01", json.dumps(body), f"typed ERR01 expected: {json.dumps(body)[:300]}")
        for r in rows:
            rec = _db_row(r["uuid"])
            self.assertNotEqual(rec[0], f"bu-stale-{SUFFIX}", "atomicity violated — a valid row landed despite the batch refusal")
            self.assertEqual(rec[2], r["version"], "version must NOT increment on a refused batch")

    # ── 5. vanished row — typed refusal ────────────────────────────────────

    def test_05_vanished_row_refused(self):
        import uuid as uuid_mod

        items = [{"uuid": str(uuid_mod.uuid4()), "version": 1}]
        st, body = _request(self.port, "POST", "/api/v1/entities/test_item/bulk-update", {"items": items, "set": {"note": "x"}})
        self.assertIn(st, (404, 409, 412), f"vanished row must refuse typed, got {st} {json.dumps(body)[:200]}")
        self.assertIn("ERR", json.dumps(body), f"typed error expected: {json.dumps(body)[:200]}")

    # ── 6. wire cap — 101 items refused ────────────────────────────────────

    def test_06_over_100_refused(self):
        import uuid as uuid_mod

        items = [{"uuid": str(uuid_mod.uuid4()), "version": 1} for _ in range(101)]
        st, body = _request(self.port, "POST", "/api/v1/entities/test_item/bulk-update", {"items": items, "set": {"note": "x"}})
        self.assertEqual(st, 400, f"101 items must refuse 400, got {st}")
        self.assertIn("1..100", json.dumps(body), f"exact validation contract: {json.dumps(body)[:200]}")

    # ── 7. allowlist — managed/immutable columns refuse ────────────────────

    def test_07_allowlist_refusal(self):
        rows = self._fresh_rows("al", n=1)
        st, body = self._bulk_update(rows, {"version": 42})
        self.assertEqual(st, 400, f"managed column in set must refuse 400, got {st} {json.dumps(body)[:300]}")
        self.assertIn("bulk-editable", json.dumps(body), f"exact allowlist contract: {json.dumps(body)[:300]}")

    # ── 8. mixed base+secured atomicity ────────────────────────────────────

    def test_08_mixed_write_atomicity(self):
        rows = self._fresh_rows("mx", n=2, extra={"secret_code": f"bu-mxold-{SUFFIX}"})
        items = [{"uuid": r["uuid"], "version": r["version"]} for r in rows]
        items[0] = {**items[0], "version": items[0]["version"] + 99}  # poison one
        st, body = _request(
            self.port, "POST", "/api/v1/entities/test_item/bulk-update",
            {"items": items, "set": {"note": f"bu-mx-{SUFFIX}", "secret_code": f"bu-mxnew-{SUFFIX}"}},
        )
        self.assertEqual(st, 409, f"the poisoned mixed batch must refuse, got {st}")
        # NEITHER the base edit NOR the secured reseal may land — one tx, one truth
        for r in rows:
            rec = _db_row(r["uuid"])
            self.assertNotEqual(rec[0], f"bu-mx-{SUFFIX}", "base edit leaked through a refused batch")
        hot = _hot_query(self.port, f"bu-mxnew-{SUFFIX}")
        self.assertEqual(hot or [], [], "secured reseal leaked through a refused batch — the index must not lie")


if __name__ == "__main__":
    unittest.main()
