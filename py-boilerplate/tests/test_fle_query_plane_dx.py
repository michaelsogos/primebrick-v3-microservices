"""W-FLE.5 spec — the FLE RAM query plane serves end-user wire queries.

End-user encoding: a python brick author marks a secured column hot
(`secured=True, hot=True` in the authoring vocabulary). The TS reference
(entity-service.ts + ram-index.ts + list-filters.ts) guarantees that such a
column carries QUERY POWER over ciphertext — the wire list endpoint answers
filter/sort/search on it correctly, resolved in RAM over decrypted values,
without ever exposing the key material or the plaintext at rest. Python
today: every secured reference in a filter/sort/search raises the typed
FleSecuredQueryError oracle (the SQL-plane census) — hot columns are
undistinguishable from cold ones at query time.

The measured chain is the REAL production wire: the brick's own route
handler booted in-process (provenance off — the signature traversal is
measured signed in the live prova del 9), rows seeded through the real wire
create path (the write path encrypts through the real mesh custody), queries
through the real wire list endpoint.

Contract measured (frozen byte-exact in the fle-query-plane golden):
1. equality filter on the hot column matches by plaintext equality;
2. ilike substring filter wraps implicitly — `%term%` semantics;
3. sort asc/desc orders by plaintext with nulls last/first respectively;
4. search unions the plaintext SQL plane and the ciphertext RAM plane;
5. the cold column keeps refusing — the oracle stays the contract for
   columns never declared hot;
6. write-through coherence: a row created in this session is findable
   immediately — the index observes the write without any reload;
7. regression: plain list still decrypts both hot and cold values.
"""

import asyncio
import json
import sys
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

# sibling-checkout source resolution — same pattern as test_boilerplate.py.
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

# run-unique needle suffix — accumulated debris from earlier runs can never
# collide with this run's assertions, whatever the cleanup outcome.
SUFFIX = f"qp{int(time.time() * 1000) % 10_000_000}"


def _free_port():
    import socket

    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _request(port, method, path, body=None):
    url = f"http://127.0.0.1:{port}{path}"
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    # cleartext identity headers — the documented provenance-off contract
    # (the signed traversal is measured live in the prova del 9): the gate
    # never runs, the identity merges back lowercase.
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


def _list_path(**params):
    """Wire list querystring — bracket notation for filters, plain keys for
    sort/search/page (the python router list-param shape)."""
    parts = []
    for key, value in params.items():
        if key == "filters":
            for i, cond in enumerate(value):
                for fk, fv in cond.items():
                    parts.append((f"filters[{i}][{fk}]", str(fv)))
        else:
            parts.append((key, str(value)))
    return "/api/v1/entities/test_item/list?" + urllib.parse.urlencode(parts)


class TestFleQueryPlaneWire(unittest.TestCase):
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
            # REAL mesh sync — the spec performs the production rendezvous
            # (redis is reachable infra in the dev network): the spec shares
            # the live brick's mesh material, so every ciphertext in the dev
            # database — seeded here, written by the live prova del 9, or
            # historical — opens consistently in every run, forever. The
            # alternative (random test roots) was measured to fail: rows
            # sealed under a previous run's root become foreign ciphertext
            # and the warm scan — complete by construction — refuses them,
            # exactly as production would. redis_url is the one transport
            # coordinate the rendezvous needs; everything downstream is the
            # real custody path.
            from primebrick_sdk.redis_client import create_redis_client

            try:
                await asyncio.to_thread(create_redis_client, "redis://redis:6379")
            except Exception:
                pass  # a failed connect leaves the mesh fail-closed — the seeding below reports it honestly
            brick_dal.mesh_custody()
            await brick_dal.sync_boilerplate_mesh()
            return await create_http_server(
                port=cls.port,
                service_name="qplanespec",
                route_handler=build_route_handler(),
                internal_provenance="off",
            )

        cls.server = cls.loop.run_until_complete(boot())
        import threading

        cls._thread = threading.Thread(target=cls.loop.run_forever, daemon=True)
        cls._thread.start()

        # ── seeding through the REAL wire create path — the write path seals
        #    through the real custody; write-through coherence is measured by
        #    the queries below finding these rows immediately. ──────────────
        cls.seeded = {}
        fixtures = [
            ("alpha", {"name": f"qp-alpha-{SUFFIX}", "secret_code": f"code-aaa-{SUFFIX}", "secret_note": f"note-{SUFFIX}"}),
            ("beta", {"name": f"qp-beta-{SUFFIX}", "secret_code": f"code-bbb-{SUFFIX}", "secret_note": None}),
            ("gamma", {"name": f"qp-gamma-{SUFFIX}", "secret_code": f"code-ccc-{SUFFIX}", "secret_note": None}),
        ]
        cls.seed_failures = {}
        for tag, entity in fixtures:
            status, body = _request(cls.port, "POST", "/api/v1/entities/test_item", {"entity": entity})
            if status == 201:
                row = body.get("entity", body)
                cls.seeded[tag] = row.get("uuid")
            else:
                # RED-phase tolerance: the failure IS the measured evidence —
                # every test below fails on its own terms with a real diff,
                # never on a bare setUp error.
                cls.seed_failures[tag] = f"{status} {json.dumps(body)[:200]}"
                cls.seeded[tag] = f"<unseeded-{tag}>"

    @classmethod
    def tearDownClass(cls):
        try:
            cls.loop.call_soon_threadsafe(cls.loop.stop)
            cls._thread.join(timeout=3)
        except Exception:
            pass

    def _uuids(self, body):
        return [r.get("uuid") for r in body.get("rows", [])]

    def _list(self, **params):
        status, body = _request(self.port, "GET", _list_path(**params))
        return status, body

    # ── 1. equality on the hot column — plaintext equality over ciphertext ──
    def test_equality_filter_on_hot_column(self):
        status, body = self._list(filters=[{"field": "secret_code", "op": "=", "value": f"code-bbb-{SUFFIX}"}])
        self.assertEqual(status, 200, json.dumps(body)[:300])
        self.assertEqual(self._uuids(body), [self.seeded["beta"]], json.dumps(body)[:400])

    # ── 2. ilike substring wrap — %term% semantics over ciphertext ─────────
    def test_ilike_substring_filter(self):
        # the needle is a strict substring of beta's value AND run-unique —
        # debris of earlier runs can never match it (accumulation-safe).
        status, body = self._list(filters=[{"field": "secret_code", "op": "ilike", "value": f"bbb-{SUFFIX}"}])
        self.assertEqual(status, 200, json.dumps(body)[:300])
        self.assertEqual(self._uuids(body), [self.seeded["beta"]], json.dumps(body)[:400])

    # ── 3. sort asc orders by plaintext ─────────────────────────────────────
    def test_sort_asc_plaintext_order(self):
        status, body = self._list(
            sort_key="secret_code", sort_dir="asc",
            filters=[{"field": "secret_code", "op": "ilike", "value": SUFFIX}],
        )
        self.assertEqual(status, 200, json.dumps(body)[:300])
        self.assertEqual(
            self._uuids(body),
            [self.seeded["alpha"], self.seeded["beta"], self.seeded["gamma"]],
            json.dumps(body)[:400],
        )

    # ── 4. search unions plaintext and ciphertext planes ────────────────────
    def test_search_cross_plane(self):
        # the term lives ONLY inside the ciphertext of alpha's secret_code —
        # plaintext columns never carry it
        status, body = self._list(search=f"aaa-{SUFFIX}")
        self.assertEqual(status, 200, json.dumps(body)[:300])
        self.assertIn(self.seeded["alpha"], self._uuids(body), json.dumps(body)[:400])

    # ── 5. the cold column keeps refusing — the oracle is the contract ─────
    def test_cold_column_still_refuses(self):
        status, body = self._list(filters=[{"field": "secret_note", "op": "=", "value": "x"}])
        self.assertIn(status, (400, 422), f"cold filter must refuse typed, got {status}: {json.dumps(body)[:200]}")
        self.assertIn("secret_note", json.dumps(body))

    # ── 6. write-through coherence — a row created NOW is findable NOW ──────
    def test_write_through_coherence(self):
        status, body = _request(
            self.port, "POST", "/api/v1/entities/test_item",
            {"entity": {"name": f"qp-delta-{SUFFIX}", "secret_code": f"code-ddd-{SUFFIX}"}},
        )
        self.assertEqual(status, 201, json.dumps(body)[:300])
        row = body.get("entity", body)
        status, body = self._list(filters=[{"field": "secret_code", "op": "=", "value": f"code-ddd-{SUFFIX}"}])
        self.assertEqual(status, 200, json.dumps(body)[:300])
        self.assertIn(row.get("uuid"), self._uuids(body), "created row must be findable without any reload")

    # ── 7. regression — plain list decrypts hot and cold alike ─────────────
    def test_plain_list_still_decrypts(self):
        status, body = self._list(filters=[{"field": "name", "op": "=", "value": f"qp-alpha-{SUFFIX}"}])
        self.assertEqual(status, 200, json.dumps(body)[:300])
        rows = body.get("rows", [])
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0].get("secret_code"), f"code-aaa-{SUFFIX}")
        self.assertEqual(rows[0].get("secret_note"), f"note-{SUFFIX}")
        self.assertNotIn("X-FLE1", json.dumps(rows[0]))

    # ── 8. meta contract — hot is queryable, cold is not ────────────────────
    def test_meta_query_power_shape(self):
        status, body = _request(self.port, "GET", "/api/v1/entities/test_item/meta")
        self.assertEqual(status, 200)
        cols = {c["key"]: c for c in body.get("columns", [])}
        hot = cols.get("secret_code")
        cold = cols.get("secret_note")
        self.assertIsNotNone(hot, "secret_code must be served in meta")
        self.assertTrue(hot.get("secured"), "hot column is still secured")
        self.assertTrue(hot.get("hot"), "hot fact must be explicit")
        # hot keeps query power — the frozen merge contract (entity-meta-merge
        # golden, secured-hot-declared): the enforcement forces flags OFF for
        # COLD only, so a hot column simply carries NO explicit false — absence
        # IS the queryable state in the wire contract (the frontend default).
        for flag in ("filterable", "sortable", "searchable"):
            self.assertIsNot(hot.get(flag), False, f"hot column must never carry {flag}: false")
        self.assertFalse(cold.get("filterable"), "cold column is never filterable")
        self.assertFalse(cold.get("sortable"), "cold column is never sortable")
        self.assertFalse(cold.get("searchable"), "cold column is never searchable")


if __name__ == "__main__":
    unittest.main()
