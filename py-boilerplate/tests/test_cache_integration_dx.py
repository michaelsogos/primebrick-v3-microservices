"""W-CACHE.2 spec — the cache INTEGRATION end-user contract: what changes for
the brick author and for the system when an entity opts into caching. Measured
through the real HTTP wire of a booted brick against the real PG and the real
Redis — nothing mocked, nothing fixture.

The end-user is the brick author. The contract (user-ratified 2026-12-26:
cache is OPT-IN by entity decoration, never opt-out; the wave starts from the
decoration):

  1. ONE LINE OF DECLARATION — marking the entity class `@cached(300_000)` is
     the whole author-facing cost: reads start populating Redis, writes start
     evicting, no other wiring is ever restated in brick code.
  2. CREATE POPULATES NOTHING — after an HTTP POST the row physically exists
     but NO redis key materializes: an insert creates a row that was never
     cached and invalidates nothing (reference contract).
  3. LIST POPULATES NOTHING — the list endpoint (findByPage family) is never
     cached and never populates: high-cardinality keys are a memory bomb and
     list views must never serve stale — the reference excludes them by
     contract.
  4. GET POPULATES — after the first HTTP GET, redis physically carries
     `dal:test_items:<uuid>` with payload keys exactly {data, etag,
     cached_at} and a TTL within (0, 300] seconds (the declared 300_000 ms).
  5. THE WIRE IS ALWAYS FRESH — a second GET composes from the DB exactly
     like the first: the entity get wire NEVER serves the cache (reference:
     freshness-critical paths go DB-first by design). Physically proven: an
     out-of-band mutation is VISIBLE on the very next wire get even while
     the key sits in redis.
  6. THE DECRYPT BOUNDARY — the cached row is the PRE-DECRYPT composition:
     `secret_note` inside redis is NOT the plaintext the wire carries (FLE
     ciphertext shape), because decrypt happens after the cache boundary.
  7. UPDATE EVICTS — after an HTTP PUT the key is physically GONE (prefix
     invalidation), and the next GET repopulates it.
  8. DELETE EVICTS — after an HTTP DELETE the key is physically gone.
  9. OPT-IN CONTRAST — the SAME traffic shape on test_customers (never
     marked) materializes NO `dal:test_customers:*` key ever: the decoration
     is the whole difference.
 10. THE KEY-ACCESS DOOR SERVES CACHE TRUTH — the internal door
     (`cached_repository().find_by_uuid`) is the one consumer that reads
     the cache: after an out-of-band PG mutation the door still serves the
     CACHED row (non-vacuous proof it did not hit the DB) — measured BEFORE
     any further wire read, because every DB-first read repopulates: the
     next wire get self-heals the cache with fresh truth, and the door then
     serves fresh too (the self-heal-through-reads property, measured).

Every redis assertion reads the brick redis physically (db 0, prefix-scoped,
never flushall — the mesh shares the instance). Every out-of-band mutation is
raw SQL outside any service path.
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

REDIS_URL = "redis://redis:6379/0"
ITEM_PREFIX = "dal:test_items:"
CUSTOMER_PREFIX = "dal:test_customers:"
MARKER = f"cache2-{int(time.time() * 1000) % 10_000_000}"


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


class TestCacheIntegration(unittest.TestCase):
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
            return await create_http_server(
                port=cls.port,
                service_name="cache2spec",
                route_handler=build_route_handler(),
                internal_provenance="off",
            )

        cls.server = cls.loop.run_until_complete(boot())
        cls._thread = threading.Thread(target=cls.loop.run_forever, daemon=True)
        cls._thread.start()

        # physical redis inspection channel — independent of any sdk machinery.
        import redis as redis_mod

        cls.rds = redis_mod.Redis.from_url(REDIS_URL, decode_responses=True)

    # ─── physical truth helpers ──────────────────────────────────────────

    def _keys(self, prefix):
        return sorted(self.rds.scan_iter(f"{prefix}*", count=200))

    def _entry(self, key):
        raw = self.rds.get(key)
        return json.loads(raw) if raw else None

    def _create_item(self, name):
        status, body = _request(
            self.port, "POST", "/api/v1/entities/test_item",
            {"entity": {"name": name, "secret_note": f"plaintext-{name}", "enabled": True}},
        )
        self.assertEqual(status, 201, f"create refused: {body}")
        return body.get("entity", body)

    def _create_customer(self, ragione):
        status, body = _request(
            self.port, "POST", "/api/v1/entities/test_customer",
            {"entity": {"ragione_sociale": ragione, "codice": "C-1"}},
        )
        self.assertEqual(status, 201, f"customer create refused: {body}")
        return body.get("entity", body)

    # ─── the contract ────────────────────────────────────────────────────

    def test_full_integration_contract(self):
        name = f"{MARKER}-a"

        # 2. CREATE POPULATES NOTHING
        created = self._create_item(name)
        uuid_value = created["uuid"]
        key = f"{ITEM_PREFIX}{uuid_value}"
        self.assertNotIn(key, self._keys(ITEM_PREFIX),
                         "create must materialize no cache key")

        # 3. LIST POPULATES NOTHING
        status, _rows = _request(self.port, "GET", "/api/v1/entities/test_item/list")
        self.assertEqual(status, 200)
        self.assertNotIn(key, self._keys(ITEM_PREFIX),
                         "list must never populate the cache")

        # 4. GET POPULATES — key, payload shape, TTL bounds
        status, first = _request(self.port, "GET", f"/api/v1/entities/test_item/{uuid_value}")
        self.assertEqual(status, 200, f"get failed: {first}")
        deadline = time.time() + 5
        while key not in self._keys(ITEM_PREFIX) and time.time() < deadline:
            time.sleep(0.1)  # fire-and-forget populate — bounded wait
        self.assertIn(key, self._keys(ITEM_PREFIX),
                      "the first get must populate the cache key physically")
        entry = self._entry(key)
        self.assertIsNotNone(entry, "cache payload must be json")
        self.assertEqual(sorted(entry.keys()), ["cached_at", "data", "etag"],
                         f"payload keys must be exactly the contract shape, got {sorted(entry.keys())}")
        ttl = self.rds.ttl(key)
        self.assertGreater(ttl, 0, "key must carry a TTL")
        self.assertLessEqual(ttl, 300, f"TTL must honor the declared 300s, got {ttl}")

        # 6. THE DECRYPT BOUNDARY — cache carries no plaintext, wire does
        wire_secret = first.get("secret_note")
        self.assertEqual(wire_secret, f"plaintext-{name}",
                         "the wire must carry the decrypted plaintext")
        cached_secret = (entry["data"] or {}).get("secret_note")
        self.assertNotEqual(cached_secret, wire_secret,
                            "the cached row must be pre-decrypt — never plaintext at rest in redis")

        # out-of-band mutation — raw SQL outside any service path
        import py_boilerplate.dal as brick_dal

        conn = brick_dal.dal_pool().raw
        cur = conn.cursor()
        cur.execute("UPDATE py_boilerplate.test_items SET note = %s WHERE uuid = %s",
                    ("OOB-MUTATED", uuid_value))
        conn.commit()
        cur.close()

        # 10a. THE DOOR SERVES CACHE TRUTH — measured BEFORE any further wire
        # read: the door answers from the cached row, so the mutation is
        # invisible to it (non-vacuous proof it never hit the DB).
        repo = brick_dal.cached_repository()
        from py_boilerplate.entities import TestItemEntity

        door_row = repo.find_by_uuid(TestItemEntity, uuid_value, throw_if_not_found=False)
        self.assertIsNotNone(door_row, "the key-access door must answer for a populated row")
        door_note = door_row.get("note") if isinstance(door_row, dict) else getattr(door_row, "note", None)
        self.assertNotEqual(door_note, "OOB-MUTATED",
                            "the door must serve the cached truth — proof it never hit the DB")

        # 5. THE WIRE IS ALWAYS FRESH — the very next wire get is DB-first:
        # the mutation is visible even while the stale row sits in the cache.
        status, second = _request(self.port, "GET", f"/api/v1/entities/test_item/{uuid_value}")
        self.assertEqual(status, 200)
        self.assertEqual(second.get("note"), "OOB-MUTATED",
                         "the wire get is DB-first — an out-of-band mutation must be visible "
                         "even while the row sits in the cache")

        # 10a-bis. SELF-HEAL THROUGH READS — that DB-first get repopulated:
        # the door now serves the fresh truth too.
        deadline = time.time() + 5
        while time.time() < deadline:
            door_row_heal = repo.find_by_uuid(TestItemEntity, uuid_value, throw_if_not_found=False)
            heal_note = door_row_heal.get("note") if isinstance(door_row_heal, dict) else getattr(door_row_heal, "note", None)
            if heal_note == "OOB-MUTATED":
                break
            time.sleep(0.1)
        self.assertEqual(heal_note, "OOB-MUTATED",
                         "a DB-first read repopulates — the cache self-heals through reads")

        # 7. UPDATE EVICTS physically
        status, updated = _request(
            self.port, "PUT",
            f"/api/v1/entities/test_item/{uuid_value}?version={second.get('version')}",
            {"entity": {"name": name, "note": "wire-written", "enabled": True,
                        "version": second.get("version")}},
        )
        self.assertIn(status, (200, 204), f"update refused: {updated}")
        deadline = time.time() + 5
        while key in self._keys(ITEM_PREFIX) and time.time() < deadline:
            time.sleep(0.05)
        self.assertNotIn(key, self._keys(ITEM_PREFIX),
                         "a write must evict the key physically")

        # repopulation on the next get
        status, third = _request(self.port, "GET", f"/api/v1/entities/test_item/{uuid_value}")
        self.assertEqual(status, 200)
        deadline = time.time() + 5
        while key not in self._keys(ITEM_PREFIX) and time.time() < deadline:
            time.sleep(0.1)
        self.assertIn(key, self._keys(ITEM_PREFIX), "the read after a write must repopulate")

        # 10b. after the eviction+repopulation the door serves fresh truth
        door_row2 = repo.find_by_uuid(TestItemEntity, uuid_value, throw_if_not_found=False)
        door_note2 = door_row2.get("note") if isinstance(door_row2, dict) else getattr(door_row2, "note", None)
        self.assertEqual(door_note2, "wire-written",
                         "after invalidation the door must serve fresh truth")

        # 8. DELETE EVICTS physically
        status, deleted = _request(
            self.port, "DELETE",
            f"/api/v1/entities/test_item/{uuid_value}?version={third.get('version')}",
        )
        self.assertIn(status, (200, 204), f"delete refused: {deleted}")
        deadline = time.time() + 5
        while key in self._keys(ITEM_PREFIX) and time.time() < deadline:
            time.sleep(0.05)
        self.assertNotIn(key, self._keys(ITEM_PREFIX),
                         "a delete must evict the key physically")

        # 9. OPT-IN CONTRAST — same traffic on the unmarked entity: no key ever
        customer = self._create_customer(f"{MARKER}-cust")
        cust_uuid = customer["uuid"]
        _request(self.port, "GET", f"/api/v1/entities/test_customer/{cust_uuid}")
        _request(self.port, "GET", f"/api/v1/entities/test_customer/{cust_uuid}")
        time.sleep(0.5)  # any fire-and-forget would have landed by now
        self.assertEqual(self._keys(CUSTOMER_PREFIX), [],
                         "an entity never marked @cached must materialize no key — "
                         "the decoration is the whole difference (opt-in ratified)")
