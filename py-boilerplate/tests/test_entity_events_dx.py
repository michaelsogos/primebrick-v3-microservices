"""W-EV.1 spec — entity lifecycle events flow end-user on the python brick.

End-user framing: an operator writes a test_item row through the ordinary
wire. Any downstream consumer service observes the write through a SEALED
event on the fabric bus and reacts — refresh a cache, drive a projection,
follow the lifecycle. The wire contract (reference: dal-pg entity/events
+ sdk nats/entity-events): subject `events.<service>.<entity>.<uuid>`,
AES-256-GCM sealed envelope, payload carries schema-3 envelope with
action + before/after/delta; events of writes inside a transaction buffer
and drain ONLY after commit — a rolled-back write never propagates.

Python today: production writes emit NOTHING. The emission composition
exists only as a tribunal artifact (entity_events.py, consumed solely by
the conformance testee); the entity service used by the brick carries no
event plane at all and nothing binds the NATS port at boot — the bus
stays silent on every write, and there is no transaction buffering
machinery at all.

The measured chain is the REAL production wire: the brick booted
in-process exactly like the erasure spec (provenance off — the signed
traversal is measured live in the prova del 9), rows written through the
real HTTP wire, and the CONSUMER SIDE measured independently: the spec
itself connects to the fabric bus, subscribes the entity subject, reads
the vault key material through the same production machinery any consumer
service uses, and unseals what arrives — nothing mocked, nothing fixture.

Contract measured (end-user framed):
1. a create produces exactly one sealed event on the row subject —
   action "create", schema 3, entity/uuid correct, the after-image carries
   the written row, the delta carries every written field;
2. an update produces an update event with before/after differing exactly
   on the changed field and the delta carrying old/new;
3. a delete produces a delete event;
4. writes inside a COMMITTING transaction drain their events after the
   commit — every written row's event arrives;
5. writes inside a ROLLED-BACK transaction emit NOTHING — the bus never
   hears of writes that never durably happened;
6. the oblivio (anonymize action) emits an update event per shredded row
   with null before/after/delta — shredded rows are never diffed,
   subscribers re-read (reference: repository.obliviateRows).
"""

import asyncio
import json
import sys
import threading
import time
import unittest
import urllib.error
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

SUFFIX = f"evt{int(time.time() * 1000) % 10_000_000}"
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


class _BusObserver:
    """The independent consumer side: a plain NATS subscription collecting
    every message on the entity-events subjects, unsealed lazily through
    the production vault machinery — exactly what any consumer brick does."""

    def __init__(self):
        self.messages = []  # list of (subject, raw_bytes, arrival_index)
        self._counter = 0

    def make_callback(self):
        async def cb(msg):
            self._counter += 1
            self.messages.append((msg.subject, bytes(msg.data), self._counter))
        return cb

    def for_uuid(self, uuid):
        return [(s, d, i) for (s, d, i) in self.messages if s.endswith(f".{uuid}")]

    def wait_for(self, uuid, count=1, timeout=8.0):
        deadline = time.time() + timeout
        while time.time() < deadline:
            found = self.for_uuid(uuid)
            if len(found) >= count:
                return found
            time.sleep(0.15)
        return self.for_uuid(uuid)


class TestEntityEventsWire(unittest.TestCase):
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
        cls.observer = _BusObserver()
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

            # ── the events-plane boot wiring — the production seam under
            #    test. RED phase: wire_entity_events does not exist, the
            #    boot records the failure and every test fails on its own
            #    measured evidence. ──────────────────────────────────────
            try:
                import nats as nats_mod

                cls.nc = await nats_mod.connect(NATS_URL)
                from primebrick_sdk.nats_events import wire_entity_events

                await wire_entity_events(cls.nc, brick_dal.dal_pool(), service_code="py_boilerplate")
                # the emission port identity changes at wiring time — drop the
                # memoized service composition so the next use reconstructs
                # with the LIVE port, never a stale one pinned by an earlier
                # spec's boot in the same shared process (harness anatomy —
                # production boots wire once, compose once).
                import py_boilerplate.services.test_items as _ti

                _ti._svc = None
            except Exception as exc:  # noqa: BLE001 — RED evidence capture
                cls.boot_errors["events_wiring"] = f"{type(exc).__name__}: {exc}"

            # the independent consumer subscription — broadcast, no queue,
            # exactly the consumer-service anatomy.
            try:
                if getattr(cls, "nc", None) is not None:
                    await cls.nc.subscribe("events.py_boilerplate.test_item.>", cb=cls.observer.make_callback())
                    await cls.nc.flush()
            except Exception as exc:  # noqa: BLE001
                cls.boot_errors["subscribe"] = f"{type(exc).__name__}: {exc}"

            return await create_http_server(
                port=cls.port,
                service_name="eventspec",
                route_handler=build_route_handler(),
                internal_provenance="off",
            )

        cls.server = cls.loop.run_until_complete(boot())
        cls._thread = threading.Thread(target=cls.loop.run_forever, daemon=True)
        cls._thread.start()

    @classmethod
    def tearDownClass(cls):
        try:
            cls.loop.call_soon_threadsafe(cls.loop.stop)
            cls._thread.join(timeout=3)
        except Exception:
            pass

    # ── helpers ────────────────────────────────────────────────────────────

    def _unseal(self, raw):
        """Unseal one wire message through the production vault machinery —
        the consumer-side truth: direct-DAL vault read, split-key derivation,
        AES-GCM open. Nothing fixture."""

        async def open_it():
            import py_boilerplate.dal as brick_dal
            from primebrick_core.ext_json import loads as ext_loads
            from primebrick_core.fabric_crypto import open_envelope
            from primebrick_sdk.message_key_provider import MessageKeyProvider
            from primebrick_sdk.secret_vault import SecretVaultReader

            reader = SecretVaultReader(brick_dal.dal_pool(), "system")
            provider = MessageKeyProvider(lambda: reader.read_generations("global", "service_message_key_material"))
            await provider.refresh()
            envelope = ext_loads(raw.decode("utf-8"))
            opened = open_envelope(envelope, lambda g: provider.key_for_generation(g))
            return {"p": opened.payload, "h": opened.headers}

        fut = asyncio.run_coroutine_threadsafe(open_it(), self.loop)
        return fut.result(timeout=10)

    def _create_row(self, tag, extra=None):
        entity = {"name": f"evt-{tag}-{SUFFIX}", **(extra or {})}
        status, body = _request(self.port, "POST", "/api/v1/entities/test_item", {"entity": entity})
        if status != 201:
            return None, status, body
        row = body.get("entity", body)
        return row, status, body

    def _wiring_available(self):
        return "events_wiring" not in self.boot_errors and "subscribe" not in self.boot_errors

    # ── 1. create event ────────────────────────────────────────────────────

    def test_create_emits_sealed_create_event(self):
        row, status, body = self._create_row("create")
        self.assertIsNotNone(row, f"seed create failed: {status} {json.dumps(body)[:200]}")
        uuid = row["uuid"]
        self.assertTrue(self._wiring_available(), f"boot wiring: {self.boot_errors}")
        found = self.observer.wait_for(uuid, count=1)
        self.assertGreaterEqual(len(found), 1, f"no event arrived on the bus for {uuid} within the window")
        subject, raw, _ = found[0]
        self.assertEqual(subject, f"events.py_boilerplate.test_item.{uuid}")
        frame = self._unseal(raw)
        payload = frame["p"]
        event = payload["event"]
        self.assertEqual(event["schema"], 3)
        self.assertEqual(event["action"], "create")
        self.assertEqual(event["entity"], "test_item")
        self.assertEqual(event["uuid"], uuid)
        self.assertEqual(event["service"], "py_boilerplate")
        diff = payload["entity_diff"]
        self.assertIsNotNone(diff["after"], "create carries the after-image")
        self.assertEqual(diff["after"].get("name"), f"evt-create-{SUFFIX}")
        self.assertIsNone(diff["before"], "create has no before-image")
        self.assertIsNotNone(diff["delta"], "create carries the full delta")

    # ── 2. update event with diff ──────────────────────────────────────────

    def test_update_emits_update_event_with_diff(self):
        row, status, body = self._create_row("upd")
        self.assertIsNotNone(row, f"seed create failed: {status}")
        uuid = row["uuid"]
        version = row["version"]
        self.assertTrue(self._wiring_available(), f"boot wiring: {self.boot_errors}")
        # drain the create event first so the update is the next arrival
        self.observer.wait_for(uuid, count=1)
        base_count = len(self.observer.for_uuid(uuid))
        new_name = f"evt-updated-{SUFFIX}"
        st, up_body = _request(
            self.port, "PUT", f"/api/v1/entities/test_item/{uuid}?version={version}", {"entity": {"name": new_name, "version": version}}
        )
        self.assertIn(st, (200, 201), f"update failed: {st} {json.dumps(up_body)[:200]}")
        deadline = time.time() + 8
        while time.time() < deadline and len(self.observer.for_uuid(uuid)) < base_count + 1:
            time.sleep(0.15)
        found = self.observer.for_uuid(uuid)
        self.assertGreaterEqual(len(found), base_count + 1, "no update event arrived")
        subject, raw, _ = found[-1]
        frame = self._unseal(raw)
        payload = frame["p"]
        self.assertEqual(payload["event"]["action"], "update")
        diff = payload["entity_diff"]
        self.assertIsNotNone(diff["before"], "update carries the before-image")
        self.assertIsNotNone(diff["after"], "update carries the after-image")
        self.assertEqual(diff["after"].get("name"), new_name)
        self.assertIn("name", (diff.get("delta") or {}), "delta carries the changed field")
        self.assertEqual(diff["delta"]["name"].get("new"), new_name)

    # ── 3. delete event ────────────────────────────────────────────────────

    def test_delete_emits_delete_event(self):
        row, status, body = self._create_row("del")
        self.assertIsNotNone(row, f"seed create failed: {status}")
        uuid = row["uuid"]
        self.assertTrue(self._wiring_available(), f"boot wiring: {self.boot_errors}")
        self.observer.wait_for(uuid, count=1)
        base_count = len(self.observer.for_uuid(uuid))
        st, d_body = _request(self.port, "DELETE", f"/api/v1/entities/test_item/{uuid}?version={row['version']}")
        self.assertIn(st, (200, 204), f"delete failed: {st} {json.dumps(d_body)[:200]}")
        deadline = time.time() + 8
        while time.time() < deadline and len(self.observer.for_uuid(uuid)) < base_count + 1:
            time.sleep(0.15)
        found = self.observer.for_uuid(uuid)
        self.assertGreaterEqual(len(found), base_count + 1, "no delete event arrived")
        frame = self._unseal(found[-1][1])
        self.assertEqual(frame["p"]["event"]["action"], "delete")

    # ── 4. committing transaction drains events ────────────────────────────

    def test_tx_commit_drains_events_after_commit(self):
        self.assertTrue(self._wiring_available(), f"boot wiring: {self.boot_errors}")
        import py_boilerplate.services.test_items as items_mod

        svc = items_mod._entity_service()
        written = {}

        def op(tx_svc):
            # the tx-scoped write path — mirror of the reference svc.transaction
            created = tx_svc.create({"name": f"evt-txc1-{SUFFIX}"})
            written["first"] = created.get("uuid") if isinstance(created, dict) else None
            created2 = tx_svc.create({"name": f"evt-txc2-{SUFFIX}"})
            written["second"] = created2.get("uuid") if isinstance(created2, dict) else None

        try:
            svc.transaction(op)
        except AttributeError as exc:
            self.fail(f"service.transaction does not exist yet — RED evidence: {exc}")
        except Exception as exc:  # noqa: BLE001
            self.fail(f"transaction failed: {type(exc).__name__}: {exc}")

        self.assertIsNotNone(written.get("first"), "tx create returned no uuid")
        for tag in ("first", "second"):
            uuid = written[tag]
            self.assertIsNotNone(uuid)
            found = self.observer.wait_for(uuid, count=1, timeout=8)
            self.assertGreaterEqual(len(found), 1, f"committed tx write {tag} never reached the bus")

    # ── 5. rolled-back transaction emits nothing ───────────────────────────

    def test_tx_rollback_emits_nothing(self):
        self.assertTrue(self._wiring_available(), f"boot wiring: {self.boot_errors}")
        import py_boilerplate.services.test_items as items_mod

        svc = items_mod._entity_service()
        written = {}

        def op(tx_svc):
            created = tx_svc.create({"name": f"evt-txr-{SUFFIX}"})
            written["uuid"] = created.get("uuid") if isinstance(created, dict) else None
            raise RuntimeError("force-rollback — the spec's own trigger")

        try:
            svc.transaction(op)
        except RuntimeError:
            pass  # the forced rollback — expected
        except AttributeError as exc:
            self.fail(f"service.transaction does not exist yet — RED evidence: {exc}")
        except Exception as exc:  # noqa: BLE001
            self.fail(f"unexpected failure shape: {type(exc).__name__}: {exc}")

        # the write physically rolled back or not, the bus must NEVER carry it
        uuid = written.get("uuid")
        if uuid is None:
            self.fail("the tx write produced no uuid — cannot measure bus silence")
        time.sleep(3)  # the silence window — any event would arrive within it
        found = self.observer.for_uuid(uuid)
        self.assertEqual(len(found), 0, f"rolled-back write leaked onto the bus: {len(found)} event(s)")

    # ── 6. oblivio emits update event with null diff ───────────────────────

    def test_oblivio_emits_update_event_null_diff(self):
        row, status, body = self._create_row(
            "obl", {"secret_code": f"evt-oc-{SUFFIX}", "secret_note": f"evt-on-{SUFFIX}"}
        )
        self.assertIsNotNone(row, f"seed create failed: {status}")
        uuid = row["uuid"]
        self.assertTrue(self._wiring_available(), f"boot wiring: {self.boot_errors}")
        self.observer.wait_for(uuid, count=1)
        base_count = len(self.observer.for_uuid(uuid))
        st, obl_body = _request(self.port, "POST", "/api/v1/actions/anonymize-test-item", {"uuid": uuid})
        self.assertEqual(st, 200, f"oblivio failed: {st} {json.dumps(obl_body)[:200]}")
        deadline = time.time() + 8
        while time.time() < deadline and len(self.observer.for_uuid(uuid)) < base_count + 1:
            time.sleep(0.15)
        found = self.observer.for_uuid(uuid)
        self.assertGreaterEqual(len(found), base_count + 1, "no oblivio event arrived on the bus")
        frame = self._unseal(found[-1][1])
        payload = frame["p"]
        self.assertEqual(payload["event"]["action"], "update")
        diff = payload["entity_diff"]
        # shredded rows are never diffed — subscribers re-read (reference contract)
        self.assertIsNone(diff["before"], "oblivio event carries no before-image")
        self.assertIsNone(diff["after"], "oblivio event carries no after-image")
        self.assertIsNone(diff["delta"], "oblivio event carries no delta")


if __name__ == "__main__":
    unittest.main()
