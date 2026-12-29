"""W-EV.2 spec — RAM query-index coherence through the events plane,
end-user framed: the index NEVER serves a lie, in any instance.

What this is about, end-user framed: every brick keeps a volatile in-memory
index of the secured values it can hot-query. That index must never serve
a lie in either direction:

- it must never keep serving plaintext of a row whose key was destroyed —
  but it ALSO must never lose a row that the database kept: an oblio inside
  a transaction that ROLLS BACK never happened, and the index must still
  serve the row's plaintext exactly like the database does. Python today:
  the eviction is eager mid-transaction — a rolled-back oblio still evicts,
  and the hot query goes silent on a row that is perfectly alive (the
  divergence ledgered in W-FLE.6, the rollback corner);
- it must align ACROSS instances: a write performed on brick instance A
  must become visible to the hot queries of brick instance B — a separate
  process with its own memory — through the entity events on the fabric
  bus. Python today: no consumption exists at all — every instance sees
  only its own writes, forever.

The measured chain is real end-to-end: TWO brick instances in two processes
(instance A spawned as a subprocess, instance B in-process) wired to the
same fabric bus and the same database, driven through their real HTTP wires
— nothing mocked, nothing fixture. The consumption side is the production
boot wiring itself (wire_entity_events).

Contract measured:
1. rollback honesty — an oblio inside a transaction that rolls back leaves
   the index coherent with the database: the hot query still matches;
2. committed oblio — regression guard: a committed oblio still evicts, now
   through the drain path (the reference anatomy);
3. cross-instance create — a row created on A becomes hot-queryable on B's
   ALREADY-WARM index (if the index were cold the warm scan would find the
   row anyway — the warmth is what makes the event the only possible
   carrier);
4. cross-instance delete — a delete on A drops the row from B's hot answers;
5. cross-instance oblio — an oblio on A drops the row from B's hot answers
   through the thin event (never diffed — B refetches and finds absence).
"""

import asyncio
import json
import subprocess
import sys
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

# sibling-checkout source resolution — same pattern as test_fle_erasure_dx.py.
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

SUFFIX = f"ram{int(time.time() * 1000) % 10_000_000}"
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


def _hot_query(port, needle, field="secret_code"):
    """One hot-column exact query through the wire — the end-user question:
    'which rows carry this secured plaintext value?'"""
    path = "/api/v1/entities/test_item/list?" + urllib.parse.urlencode(
        {f"filters[0][field]": field, "filters[0][op]": "=", "filters[0][value]": needle}
    )
    status, body = _request(port, "GET", path)
    if status != 200:
        return None
    return [r.get("uuid") for r in body.get("rows", [])]


class TestRamCoherence(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import py_boilerplate.dal as brick_dal
        from py_boilerplate.service_routes import build_route_handler
        from primebrick_sdk.auth_config import init_auth_config, load_auth_config

        class _AuthConfigStub:
            async def load(self):
                return {}

        init_auth_config(_AuthConfigStub())

        # ── instance B — in-process, the spec's own brick ──────────────────
        cls.port_b = _free_port()
        cls.loop = asyncio.new_event_loop()
        cls.boot_errors = {}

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
            except Exception as exc:  # noqa: BLE001 — RED evidence capture
                cls.boot_errors["events_wiring"] = f"{type(exc).__name__}: {exc}"
            return await create_http_server(
                port=cls.port_b,
                service_name="ramspec",
                route_handler=build_route_handler(),
                internal_provenance="off",
            )

        cls.server = cls.loop.run_until_complete(boot())
        cls._thread = threading.Thread(target=cls.loop.run_forever, daemon=True)
        cls._thread.start()

        # ── instance A — the subprocess, a genuinely separate memory ───────
        cls.port_a = _free_port()
        helper = str(Path(__file__).resolve().parent / "_echo_instance.py")
        cls.proc_a = subprocess.Popen(
            [sys.executable, helper, str(cls.port_a)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        # readiness: the wire answers — poll with a bounded deadline
        deadline = time.time() + 30
        ready = False
        while time.time() < deadline:
            try:
                status, _ = _request(cls.port_a, "GET", "/api/v1/entities/test_item/list?page_size=1")
                if status in (200, 400):
                    ready = True
                    break
            except Exception:
                pass
            time.sleep(0.4)
        cls.instance_a_ready = ready

    @classmethod
    def tearDownClass(cls):
        try:
            cls.proc_a.terminate()
            cls.proc_a.wait(timeout=5)
        except Exception:
            try:
                cls.proc_a.kill()
            except Exception:
                pass
        try:
            cls.loop.call_soon_threadsafe(cls.loop.stop)
            cls._thread.join(timeout=3)
        except Exception:
            pass

    # ── helpers ────────────────────────────────────────────────────────────

    def _create(self, port, tag, extra=None):
        entity = {"name": f"ram-{tag}-{SUFFIX}", **(extra or {})}
        status, body = _request(port, "POST", "/api/v1/entities/test_item", {"entity": entity})
        if status != 201:
            return None
        return body.get("entity", body)

    def _wait_hot_present(self, port, needle, timeout=10.0):
        deadline = time.time() + timeout
        while time.time() < deadline:
            uuids = _hot_query(port, needle)
            if uuids:
                return uuids
            time.sleep(0.3)
        return _hot_query(port, needle) or []

    def _wait_hot_absent(self, port, needle, timeout=10.0):
        deadline = time.time() + timeout
        while time.time() < deadline:
            uuids = _hot_query(port, needle)
            if uuids == []:
                return True
            time.sleep(0.3)
        return (_hot_query(port, needle) or []) == []

    # ── 1. rollback honesty — the rerouting proof ──────────────────────────

    def test_01_rollback_oblivio_keeps_index_coherent(self):
        needle = f"ram-rb-{SUFFIX}"
        row = self._create(self.port_b, "rb", {"secret_code": needle, "secret_note": f"ram-rbn-{SUFFIX}"})
        self.assertIsNotNone(row, "seed create failed")
        uuid = row["uuid"]
        # warm + baseline: the plaintext is hot-queryable before anything happens
        self.assertIn(uuid, self._wait_hot_present(self.port_b, needle), "baseline: freshly written plaintext must be hot-queryable")

        import py_boilerplate.services.test_items as items_mod

        svc = items_mod._entity_service()

        def failing_op(tx_svc):
            tx_svc.obliviate_rows(
                [{"schema": "py_boilerplate", "table": "test_items", "uuid": str(uuid)}],
                actor="system:py_boilerplate",
            )
            raise RuntimeError("force-rollback — the oblio never happened")

        try:
            svc.transaction(failing_op)
        except RuntimeError:
            pass

        # the database kept the row — the index must agree: the plaintext is
        # still hot-queryable. TODAY (eager eviction): the drop already fired
        # mid-tx, the query goes silent on a living row — the measured lie.
        uuids = self._wait_hot_present(self.port_b, needle, timeout=4)
        self.assertIn(uuid, uuids, "rolled-back oblio must never evict — the row is alive and the index must serve it")

    # ── 2. committed oblio still evicts — regression guard ─────────────────

    def test_02_committed_oblivio_evicts(self):
        needle = f"ram-co-{SUFFIX}"
        row = self._create(self.port_b, "co", {"secret_code": needle, "secret_note": f"ram-con-{SUFFIX}"})
        self.assertIsNotNone(row, "seed create failed")
        uuid = row["uuid"]
        self.assertIn(uuid, self._wait_hot_present(self.port_b, needle), "baseline warm")
        st, body = _request(self.port_b, "POST", "/api/v1/actions/anonymize-test-item", {"uuid": uuid})
        self.assertEqual(st, 200, f"oblivio failed: {st} {json.dumps(body)[:200]}")
        self.assertTrue(self._wait_hot_absent(self.port_b, needle, timeout=5),
                        "committed oblio must evict — the plaintext no longer exists")

    # ── 3. cross-instance create aligns a warm index ───────────────────────

    def test_03_cross_instance_create_aligns(self):
        self.assertTrue(self.instance_a_ready, "instance A subprocess never became ready — cannot measure cross-instance")
        needle = f"ram-xa-{SUFFIX}"
        # warm B's index FIRST — a probe query against a needle that matches
        # nothing yet. From this moment B's column is ready: a fresh scan
        # will never run again, so only the EVENT can carry the new write in.
        self.assertEqual(_hot_query(self.port_b, needle), [], "probe must match nothing — the row does not exist yet")
        row = self._create(self.port_a, "xa", {"secret_code": needle, "secret_note": f"ram-xan-{SUFFIX}"})
        self.assertIsNotNone(row, "create on instance A failed")
        uuid = row["uuid"]
        found = self._wait_hot_present(self.port_b, needle, timeout=10)
        self.assertIn(uuid, found,
                      "cross-instance create must align B's warm index through the bus event — today B sees only its own writes")

    # ── 4. cross-instance delete drops ─────────────────────────────────────

    def test_04_cross_instance_delete_drops(self):
        self.assertTrue(self.instance_a_ready, "instance A subprocess never became ready")
        needle = f"ram-xd-{SUFFIX}"
        row = self._create(self.port_a, "xd", {"secret_code": needle, "secret_note": f"ram-xdn-{SUFFIX}"})
        self.assertIsNotNone(row, "create on instance A failed")
        uuid = row["uuid"]
        # prerequisite: the row must first BE visible on B (same mechanism as
        # test 3 — the wait doubles as the alignment evidence)
        self.assertIn(uuid, self._wait_hot_present(self.port_b, needle, timeout=10),
                      "prerequisite: the row never became visible on B — measurement impossible")
        st, _ = _request(self.port_a, "DELETE", f"/api/v1/entities/test_item/{uuid}?version={row['version']}")
        self.assertIn(st, (200, 204), f"delete on A refused: {st}")
        self.assertTrue(self._wait_hot_absent(self.port_b, needle, timeout=10),
                        "cross-instance delete must drop the row from B's hot answers")

    # ── 5. cross-instance oblio drops ──────────────────────────────────────

    def test_05_cross_instance_oblivio_drops(self):
        self.assertTrue(self.instance_a_ready, "instance A subprocess never became ready")
        needle = f"ram-xo-{SUFFIX}"
        row = self._create(self.port_a, "xo", {"secret_code": needle, "secret_note": f"ram-xon-{SUFFIX}"})
        self.assertIsNotNone(row, "create on instance A failed")
        uuid = row["uuid"]
        self.assertIn(uuid, self._wait_hot_present(self.port_b, needle, timeout=10),
                      "prerequisite: the row never became visible on B — measurement impossible")
        st, body = _request(self.port_a, "POST", "/api/v1/actions/anonymize-test-item", {"uuid": uuid})
        self.assertEqual(st, 200, f"oblivio on A refused: {st} {json.dumps(body)[:200]}")
        self.assertTrue(self._wait_hot_absent(self.port_b, needle, timeout=10),
                        "cross-instance oblio must drop the row from B's hot answers through the thin event")


if __name__ == "__main__":
    unittest.main()
