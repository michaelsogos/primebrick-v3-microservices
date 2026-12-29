"""W-FLE.6 spec — the erasure circle closes end-user on the python brick.

End-user encoding: an operator invokes the oblivio on a test_item row that
carries secured personal data (secret_code hot, secret_note cold). The TS
reference contract (field-security.mdx piece 9 — crypto-shredding): from
that instant the person's data stops existing PHYSICALLY — unreadable for
anyone, forever, including backups — because the per-record key is
destroyed, while the business shell (name, active, audit columns) survives
with anonymized_at stamped. Python today: NO primitive destroys the keys —
destroyed_at is never written by anyone, the circle never closes.

The measured chain is the REAL production wire: the brick's own route
handler booted in-process (provenance off — the signature traversal is
measured signed in the live prova del 9), rows seeded through the real wire
create path, the oblivio invoked through the real wire action endpoint
POST /api/v1/actions/anonymize-test-item {uuid}.

Contract measured (the erasure circle, end-user framed):
1. the oblivio answers the production shape: anonymized true,
   already_anonymized false, anonymized_at stamped, chain_rows 0;
2. after the oblivio the row reads back WITHOUT the secured properties —
   absent entirely, never null, never sentinel — while the business shell
   (name, active) and the anonymized_at stamp are present;
3. the list wire agrees: secured values absent, shell rows present;
4. idempotence: a second oblivio is a success no-op — already_anonymized
   true, chain_rows 0;
5. a secured write after the oblivio is refused typed — custody never
   resurrects erased data;
6. a plaintext-only write after the oblivio is accepted — the business
   shell stays alive and correctable;
7. RAM query coherence: the hot-column filter no longer matches the
   obliterated plaintext — the index never serves erased data;
8. regression: sibling rows keep serving their secured values normally.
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
SUFFIX = f"era{int(time.time() * 1000) % 10_000_000}"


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


class TestFleErasureWire(unittest.TestCase):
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
            # REAL mesh sync — same doctrine as the query-plane spec: the
            # production rendezvous over the reachable redis, so ciphertext
            # opens consistently across runs forever.
            from primebrick_sdk.redis_client import create_redis_client

            try:
                await asyncio.to_thread(create_redis_client, "redis://redis:6379")
            except Exception:
                pass  # a failed connect leaves the mesh fail-closed — the seeding below reports it honestly
            brick_dal.mesh_custody()
            await brick_dal.sync_boilerplate_mesh()
            return await create_http_server(
                port=cls.port,
                service_name="erasurespec",
                route_handler=build_route_handler(),
                internal_provenance="off",
            )

        cls.server = cls.loop.run_until_complete(boot())
        import threading

        cls._thread = threading.Thread(target=cls.loop.run_forever, daemon=True)
        cls._thread.start()

        # ── seeding through the REAL wire create path — target carries both
        #    secured columns; the control sibling proves the blast radius is
        #    exactly the target row. ────────────────────────────────────────
        cls.seeded = {}
        cls.seed_failures = {}
        fixtures = [
            ("target", {"name": f"era-target-{SUFFIX}", "secret_code": f"era-code-{SUFFIX}", "secret_note": f"era-note-{SUFFIX}"}),
            ("control", {"name": f"era-control-{SUFFIX}", "secret_code": f"era-ctrl-{SUFFIX}", "secret_note": f"era-ctrlnote-{SUFFIX}"}),
        ]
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

        # ── the oblivio itself — once per class, through the real wire
        #    action endpoint. The response shape is asserted per-test below;
        #    RED phase: the action does not exist, the 404 IS the evidence. ──
        cls.oblivio_status, cls.oblivio_body = _request(
            cls.port, "POST", "/api/v1/actions/anonymize-test-item", {"uuid": cls.seeded["target"]}
        )

    @classmethod
    def tearDownClass(cls):
        try:
            cls.loop.call_soon_threadsafe(cls.loop.stop)
            cls._thread.join(timeout=3)
        except Exception:
            pass

    def _get_row(self, uuid):
        return _request(self.port, "GET", f"/api/v1/entities/test_item/{uuid}")

    # ── 1. the oblivio answers the production shape ─────────────────────────
    def test_oblivio_response_shape(self):
        self.assertEqual(self.oblivio_status, 200, f"oblivio status {self.oblivio_status}: {json.dumps(self.oblivio_body)[:300]}")
        body = self.oblivio_body
        result = body.get("result", body)
        self.assertIs(result.get("anonymized"), True, json.dumps(body)[:300])
        self.assertIs(result.get("already_anonymized"), False, json.dumps(body)[:300])
        self.assertIsNotNone(result.get("anonymized_at"), json.dumps(body)[:300])
        self.assertEqual(result.get("chain_rows"), 0, json.dumps(body)[:300])

    # ── 2. read-after-erasure — absence by physics, shell survives ─────────
    def test_read_after_erasure_absence(self):
        status, body = self._get_row(self.seeded["target"])
        self.assertEqual(status, 200, json.dumps(body)[:300])
        row = body.get("entity", body)
        self.assertNotIn("secret_code", row, f"secret_code must be ABSENT, got: {sorted(row.keys())}")
        self.assertNotIn("secret_note", row, f"secret_note must be ABSENT, got: {sorted(row.keys())}")
        # the business shell survives — the plaintext-write test may rename the
        # row before this one reads it (alphabetical test order), so the
        # assertion keys on the run-unique prefix, never the exact value.
        self.assertTrue(
            str(row.get("name") or "").startswith(f"era-target-") and str(row.get("name") or "").endswith(SUFFIX),
            f"shell name must survive the oblio, got {row.get('name')!r}",
        )
        self.assertIsNotNone(row.get("anonymized_at"), "anonymized_at must be stamped")

    # ── 3. the list wire agrees ─────────────────────────────────────────────
    def test_list_after_erasure_absence(self):
        path = "/api/v1/entities/test_item/list?" + urllib.parse.urlencode(
            {"filters[0][field]": "name", "filters[0][op]": "=", "filters[0][value]": f"era-target-{SUFFIX}"}
        )
        status, body = _request(self.port, "GET", path)
        self.assertEqual(status, 200, json.dumps(body)[:300])
        rows = body.get("rows", [])
        self.assertEqual(len(rows), 1, json.dumps(body)[:300])
        row = rows[0]
        self.assertNotIn("secret_code", row)
        self.assertNotIn("secret_note", row)
        self.assertIsNotNone(row.get("anonymized_at"))

    # ── 4. idempotence — the second oblivio is a success no-op ─────────────
    def test_repeat_oblivio_idempotent(self):
        status, body = _request(
            self.port, "POST", "/api/v1/actions/anonymize-test-item", {"uuid": self.seeded["target"]}
        )
        self.assertEqual(status, 200, f"repeat oblivio status {status}: {json.dumps(body)[:300]}")
        result = body.get("result", body)
        self.assertIs(result.get("anonymized"), True, json.dumps(body)[:300])
        self.assertIs(result.get("already_anonymized"), True, json.dumps(body)[:300])
        self.assertEqual(result.get("chain_rows"), 0, json.dumps(body)[:300])

    # ── 5. secured write after the oblivio — refused typed, never resurrected
    def test_secured_write_after_erasure_refused(self):
        status, body = self._get_row(self.seeded["target"])
        row = body.get("entity", body)
        status, body = _request(
            self.port,
            "PUT",
            f"/api/v1/entities/test_item/{self.seeded['target']}",
            {"entity": {"secret_code": "resurrection-attempt", "version": row.get("version")}},
        )
        self.assertIn(status, (400, 409, 422, 500), f"secured write must refuse, got {status}")
        self.assertIn("destroyed", json.dumps(body).lower(), json.dumps(body)[:300])

    # ── 6. plaintext write after the oblivio — the shell stays alive ────────
    def test_plaintext_write_after_erasure_allowed(self):
        status, body = self._get_row(self.seeded["target"])
        row = body.get("entity", body)
        status, body = _request(
            self.port,
            "PUT",
            f"/api/v1/entities/test_item/{self.seeded['target']}",
            {"entity": {"name": f"era-target-renamed-{SUFFIX}", "version": row.get("version")}},
        )
        self.assertEqual(status, 200, f"plaintext write must succeed, got {status}: {json.dumps(body)[:300]}")

    # ── 7. RAM query coherence — the index never serves erased data ─────────
    def test_ram_query_no_longer_matches(self):
        path = "/api/v1/entities/test_item/list?" + urllib.parse.urlencode(
            {"filters[0][field]": "secret_code", "filters[0][op]": "=", "filters[0][value]": f"era-code-{SUFFIX}"}
        )
        status, body = _request(self.port, "GET", path)
        self.assertEqual(status, 200, json.dumps(body)[:300])
        uuids = [r.get("uuid") for r in body.get("rows", [])]
        self.assertNotIn(self.seeded["target"], uuids, f"erased plaintext must not match, got {uuids}")

    # ── 8. regression — the control sibling keeps serving normally ──────────
    def test_control_row_unaffected(self):
        status, body = self._get_row(self.seeded["control"])
        self.assertEqual(status, 200, json.dumps(body)[:300])
        row = body.get("entity", body)
        self.assertEqual(row.get("secret_code"), f"era-ctrl-{SUFFIX}", json.dumps(body)[:300])
        self.assertEqual(row.get("secret_note"), f"era-ctrlnote-{SUFFIX}", json.dumps(body)[:300])
        self.assertIsNone(row.get("anonymized_at"), "control row must never be stamped")


if __name__ == "__main__":
    unittest.main()
