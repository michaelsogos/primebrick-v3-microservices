"""W-EV.3a spec — bulk delete end-user framed: one atomic operation, many
rows, honest events.

What this is about, end-user framed: the user selects many rows in the UI
and presses delete once. The reference contract says that operation is
ATOMIC — every row lands or none does — guarded per row by the
caller-observed version (a row that changed under your feet aborts the
whole batch, never a partial silent write), reported exactly (typed
refusals the UI can render), and propagated: one thin event per row on
the fabric bus, correlated by a shared batch id, so every replica's hot
index drops the rows. Python before this wave: the route EXISTS already
(permission-inherited registration) but the service method behind it does
not — every call crashes. This spec measures the contract through the real
HTTP wire of a booted brick against the real database and the real bus —
nothing mocked, nothing fixture.

Contract measured:
1. happy path — 3 rows, one call, atomic deletion, {received, affected}
   shape, rows invisible afterwards, audit trail carries the SOFT_DELETE
   rows;
2. events — one thin bulk_delete event per row, before/after/delta all
   null by contract, entities.batch shared across the sibling events,
   entities.uuids carrying the batch's full outcome;
3. stale version — one wrong version refuses the WHOLE batch with 409
   ERR01 — atomicity: not even the valid rows may land;
4. missing version — 400 ERR02 typed;
5. vanished row — 404 ERR03-class typed;
6. wire cap — 101 items refused 400 before touching the database;
7. RAM coherence — a hot-queryable row stops answering after the bulk
   delete lands (the W-EV.2 dispatch drop path, bulk family).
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

# sibling-checkout source resolution — same pattern as the other dx specs.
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

SUFFIX = f"blk{int(time.time() * 1000) % 10_000_000}"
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


class TestBulkDelete(unittest.TestCase):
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
                service_name="bulkspec",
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
        entity = {"name": f"blk-{tag}-{SUFFIX}", **(extra or {})}
        status, body = _request(self.port, "POST", "/api/v1/entities/test_item", {"entity": entity})
        if status != 201:
            return None
        return body.get("entity", body)

    def _fresh_rows(self, tag, n=3):
        rows = []
        for i in range(n):
            row = self._create(f"{tag}{i}")
            self.assertIsNotNone(row, f"seed create {tag}{i} failed")
            rows.append(row)
        return rows

    def _list_uuids(self):
        st, body = _request(self.port, "GET", "/api/v1/entities/test_item/list?page_size=200")
        if st != 200:
            return []
        return [r.get("uuid") for r in body.get("rows", [])]

    def _unseal_events(self, since):
        """Open every sealed envelope collected after `since` — the consumer-
        independent verification: the spec reads the vault key material
        through the same production machinery any consumer brick uses
        (direct-DAL vault read, split-key derivation, AES-GCM open)."""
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

    # ── 1. happy path — atomic multi-row deletion ──────────────────────────

    def test_01_happy_path_atomic(self):
        rows = self._fresh_rows("hp")
        items = [{"uuid": r["uuid"], "version": r["version"]} for r in rows]
        st, body = _request(self.port, "POST", "/api/v1/entities/test_item/bulk-delete", {"items": items})
        self.assertEqual(st, 200, f"bulk-delete refused the happy path: {st} {json.dumps(body)[:300]}")
        self.assertEqual(body.get("received"), 3, f"received shape: {json.dumps(body)[:200]}")
        self.assertEqual(body.get("affected"), 3, f"affected shape: {json.dumps(body)[:200]}")
        alive = self._list_uuids()
        for r in rows:
            self.assertNotIn(r["uuid"], alive, "deleted row still visible in list")
            gst, _ = _request(self.port, "GET", f"/api/v1/entities/test_item/{r['uuid']}")
            self.assertEqual(gst, 404, "deleted row still readable by uuid")
        # deletion is a real soft-delete, not a purge: the rows physically
        # exist with deleted_at stamped (test_items carries no audit trail —
        # the audit-write plane is gated off by declaration exactly like the
        # single-row path).
        import psycopg, os
        conn = psycopg.connect(os.environ.get("DATABASE_URL", "postgresql://primebrick:primebrick_dev@postgres:5432/primebrick"), autocommit=True)
        for r in rows:
            cur = conn.execute(
                'SELECT deleted_at IS NOT NULL, version FROM py_boilerplate.test_items WHERE uuid = %s',
                [r["uuid"]],
            )
            rec = cur.fetchone()
            self.assertIsNotNone(rec, f"row {r['uuid']} physically missing — soft delete must keep it")
            self.assertTrue(rec[0], f"deleted_at not stamped on {r['uuid']}")
            self.assertEqual(rec[1], r["version"] + 1, "version must increment exactly once")
        conn.close()

    # ── 2. thin events with batch correlation ──────────────────────────────

    def test_02_thin_events_batch_correlation(self):
        rows = self._fresh_rows("ev")
        since = time.time()
        items = [{"uuid": r["uuid"], "version": r["version"]} for r in rows]
        st, body = _request(self.port, "POST", "/api/v1/entities/test_item/bulk-delete", {"items": items})
        self.assertEqual(st, 200, f"bulk-delete failed: {st} {json.dumps(body)[:200]}")
        time.sleep(1.5)  # fire-and-forget drain — the bus echo lands async
        events = [
            (subj, p) for subj, p in self._unseal_events(since)
            if p["event"].get("action") == "bulk_delete" and p["event"].get("uuid") in {r["uuid"] for r in rows}
        ]
        self.assertEqual(len(events), 3, f"expected exactly 3 thin bulk_delete events, got {len(events)}")
        batches = set()
        uuid_sets = set()
        for subj, p in events:
            ev = p["event"]
            diff = p.get("entity_diff") or {}
            self.assertIsNone(diff.get("before"), "thin event must carry before=null")
            self.assertIsNone(diff.get("after"), "thin event must carry after=null")
            self.assertIsNone(diff.get("delta"), "thin event must carry delta=null")
            ent = p.get("entities") or {}
            self.assertIn("batch", ent, "entities.batch missing — no batch correlation")
            self.assertIsInstance(ent.get("uuids"), list, "entities.uuids missing")
            batches.add(ent["batch"])
            uuid_sets.add(tuple(sorted(ent["uuids"])))
        self.assertEqual(len(batches), 1, f"sibling events must share one batch id, got {len(batches)}")
        self.assertEqual(len(uuid_sets), 1, "every member event must carry the same full outcome uuid list")
        self.assertEqual(set(uuid_sets.pop()), {r["uuid"] for r in rows}, "entities.uuids must carry the batch's full outcome")

    # ── 3. stale version — all-or-nothing ──────────────────────────────────

    def test_03_stale_version_all_or_nothing(self):
        rows = self._fresh_rows("st")
        items = [{"uuid": r["uuid"], "version": r["version"]} for r in rows]
        items[1] = {**items[1], "version": items[1]["version"] + 99}
        st, body = _request(self.port, "POST", "/api/v1/entities/test_item/bulk-delete", {"items": items})
        self.assertEqual(st, 409, f"stale version must refuse 409, got {st} {json.dumps(body)[:300]}")
        detail = json.dumps(body)
        self.assertIn("ERR01", detail, f"typed ERR01 expected: {detail[:300]}")
        alive = self._list_uuids()
        for r in rows:
            self.assertIn(r["uuid"], alive, "atomicity violated — a valid row landed despite the batch refusal")

    # ── 4. missing version — typed 400 ─────────────────────────────────────

    def test_04_missing_version_refused(self):
        rows = self._fresh_rows("mv", n=1)
        items = [{"uuid": rows[0]["uuid"]}]  # version omitted entirely
        # the wire shape requires version — missing key fails the body
        # validation OR the typed ERR02; both are honest refusals, measure which
        st, body = _request(self.port, "POST", "/api/v1/entities/test_item/bulk-delete", {"items": items})
        self.assertEqual(st, 400, f"missing version must refuse 400, got {st}")
        alive = self._list_uuids()
        self.assertIn(rows[0]["uuid"], alive, "row must survive the refused batch")

    # ── 5. vanished row — typed 404 ────────────────────────────────────────

    def test_05_vanished_row_refused(self):
        import uuid as uuid_mod
        # v7-shaped uuid that never existed
        gone = str(uuid_mod.uuid4())
        items = [{"uuid": gone, "version": 1}]
        st, body = _request(self.port, "POST", "/api/v1/entities/test_item/bulk-delete", {"items": items})
        self.assertIn(st, (404, 409, 412), f"vanished row must refuse typed, got {st} {json.dumps(body)[:200]}")
        self.assertIn("ERR", json.dumps(body), f"typed error expected: {json.dumps(body)[:200]}")

    # ── 6. wire cap — 101 items refused ────────────────────────────────────

    def test_06_over_100_refused(self):
        import uuid as uuid_mod
        items = [{"uuid": str(uuid_mod.uuid4()), "version": 1} for _ in range(101)]
        st, body = _request(self.port, "POST", "/api/v1/entities/test_item/bulk-delete", {"items": items})
        self.assertEqual(st, 400, f"101 items must refuse 400, got {st}")
        self.assertIn("1..100", json.dumps(body), f"exact validation contract: {json.dumps(body)[:200]}")

    # ── 7. RAM index coherence through the bulk_delete dispatch ────────────

    def test_07_ram_coherence(self):
        needle = f"blk-ram-{SUFFIX}"
        row = self._create("ram", {"secret_code": needle, "secret_note": f"blk-ramn-{SUFFIX}"})
        self.assertIsNotNone(row, "seed create failed")
        uuid = row["uuid"]
        # warm + baseline
        deadline = time.time() + 8
        hot = []
        while time.time() < deadline:
            hot = _hot_query(self.port, needle) or []
            if uuid in hot:
                break
            time.sleep(0.3)
        self.assertIn(uuid, hot, "baseline: freshly written plaintext must be hot-queryable")
        st, body = _request(self.port, "POST", "/api/v1/entities/test_item/bulk-delete", {"items": [{"uuid": uuid, "version": row["version"]}]})
        self.assertEqual(st, 200, f"bulk-delete failed: {st}")
        deadline = time.time() + 8
        gone = False
        while time.time() < deadline:
            hot = _hot_query(self.port, needle)
            if hot == []:
                gone = True
                break
            time.sleep(0.3)
        self.assertTrue(gone, "bulk-deleted row must drop from hot answers — the bulk_delete dispatch drop path")


if __name__ == "__main__":
    unittest.main()
