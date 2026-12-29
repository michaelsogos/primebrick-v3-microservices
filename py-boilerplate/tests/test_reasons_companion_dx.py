"""W-RSN.2 spec — reason-companion administration end-user framed: the
vocabulary and the graph are managed through the REST wire, never SQL,
and the write path protects active graph paths from orphaning.

What this is about, end-user framed: the compliance officer opens the
dictionary pages of the deletion-reason machinery and works them like any
other vocabulary — creates the entries ("gdpr_request", "duplicate"),
orders them, writes the rules ("when a row is deleted, a reason is
required"). Then the dangerous moment: somebody deletes a vocabulary entry
that a rule still needs — the rule would answer with NOTHING, and every
mandated deletion would either deadlock or silently lose its enforcement.
The reference contract says the write path REFUSES that deletion with a
typed error (ERR14) — a graph path can never fall from non-empty to zero
active reasons atomically. Python before this wave: the companion entities
do not exist at the wire at all (every route 404), and the orphaning
protection is absent by construction.

Fixture doctrine: the spec seeds nothing directly — every row is created
THROUGH THE WIRE (that is the measurement). The test_item rows the
enforcement loop needs are seeded through the entity wire exactly like
the reasons spec. Teardown removes every companion row (the entity-wide
configuration anti-pollution discipline of W-RSN.1 — the shared dev
surface is left exactly as found).

Contract measured:
1. vocab list route exists — GET list answers 200 (derivation mounted it);
2. graph list route exists — same;
3. create vocab row via wire — 201, the echo carries code/label_key/sort;
4. create validators fail-closed — missing code 400, unknown field 400,
   translations sibling 400;
5. create graph row via wire — 201 with null condition + all value;
6. the wire-seeded vocabulary drives the enforcement — a test_item delete
   without reason is refused 400 (the full end-user loop, nothing SQL);
7. anti-orphan single — the ONLY active vocab row of an all-graph cannot
   be deleted: 400 ERR14, the row survives;
8. legitimate pruning passes — two active rows, one deletion lands 200
   (the sibling keeps the path fed);
9. anti-orphan fixed — the row a fixed graph points at cannot be deleted;
10. anti-orphan bulk — bulk-deleting every vocab row is refused wholesale,
    nothing deleted (all-or-nothing);
11. update validators — version required, unknown field rejected 400.
"""
import asyncio
import json
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
import uuid as uuid_mod

import psycopg

SUFFIX = f"rsn2{int(time.time() * 1000) % 10_000_000}"
VOCAB = "test_item_deleted_at_reasons"
GRAPH = "test_item_deleted_at_reason_graph"


def _free_port():
    import socket
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _request(port, method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    headers = {
        # the gateway-resolved identity every spec harness carries — the
        # auth chain deserializes the user from headers exactly like the
        # production gateway seals them (test_reasons_dx canonical shape).
        "x-user-id": "00000000-0000-0000-0000-0000000000aa",
        "x-user-permissions": "_authenticated_user,_authenticated_admin",
        "x-user-is-admin": "true",
    }
    if data:
        headers["content-type"] = "application/json"
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            raw = resp.read()
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw) if raw else {}
        except Exception:
            return e.code, {"raw": raw[:300].decode(errors="replace")}


def _reset_companions(conn):
    with conn.transaction():
        conn.execute("DELETE FROM py_boilerplate.test_items_deleted_at_reason_graphs")
        conn.execute("DELETE FROM py_boilerplate.test_items_deleted_at_reasons")


class TestReasonCompanions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import py_boilerplate.dal as brick_dal
        from py_boilerplate.service_routes import build_route_handler
        from primebrick_sdk.auth_config import init_auth_config, load_auth_config
        from primebrick_sdk.http_server import create_http_server

        class _AuthConfigStub:
            async def load(self):
                return {}

        init_auth_config(_AuthConfigStub())
        cls.port = _free_port()
        cls.loop = asyncio.new_event_loop()

        async def boot():
            brick_dal.init_dal()
            await load_auth_config()
            return await create_http_server(
                port=cls.port,
                service_name="reasoncompspec",
                route_handler=build_route_handler(),
                internal_provenance="off",
            )

        cls.server = cls.loop.run_until_complete(boot())
        cls._thread = threading.Thread(target=cls.loop.run_forever, daemon=True)
        cls._thread.start()
        cls.conn = psycopg.connect(
            "postgresql://primebrick:primebrick_dev@postgres:5432/primebrick", autocommit=True
        )
        # no fixture DDL by doctrine: the canonical patch chain owns the
        # physical shape (db-meta/patches, applied by the brick boot the
        # deployed container ran) — a spec-side CREATE would race it and
        # shadow the shape permanently (the W-RSN.1 fixture lesson).
        _reset_companions(cls.conn)

    @classmethod
    def tearDownClass(cls):
        # anti-pollution discipline (W-RSN.1): companion rows are entity-wide
        # configuration in the SHARED dev database — the spec leaves the
        # surface exactly as found.
        try:
            _reset_companions(cls.conn)
        except Exception:
            pass
        try:
            cls.conn.close()
        except Exception:
            pass
        try:
            cls.loop.call_soon_threadsafe(cls.loop.stop)
        except Exception:
            pass

    def setUp(self):
        _reset_companions(self.conn)

    # ── helpers — everything through the wire, never SQL ────────────────

    def _create_vocab(self, code, label_key, sort=0):
        return _request(self.port, "POST", f"/api/v1/entities/{VOCAB}", {"entity": {"code": code, "label_key": label_key, "sort": sort}})

    def _create_graph(self, code, value, condition=None, sort=0):
        return _request(self.port, "POST", f"/api/v1/entities/{GRAPH}", {"entity": {"code": code, "sort": sort, "condition": condition, "value": value}})

    def _vocab_rows(self):
        st, body = _request(self.port, "GET", f"/api/v1/entities/{VOCAB}/list")
        if st != 200:
            return []
        return body.get("rows") or body.get("items") or []

    def _seed_item(self, tag):
        name = f"rsn2-{tag}-{SUFFIX}-{uuid_mod.uuid4().hex[:6]}"
        st, body = _request(self.port, "POST", "/api/v1/entities/test_item", {"entity": {"name": name, "enabled": True}})
        self.assertEqual(st, 201, f"seed create failed: {st} {json.dumps(body)[:200]}")
        ent = body.get("entity", body)
        return ent["uuid"], ent.get("version", 1)

    # ── the contract ─────────────────────────────────────────────────────

    def test_01_vocab_list_route_exists(self):
        st, body = _request(self.port, "GET", f"/api/v1/entities/{VOCAB}/list")
        self.assertEqual(st, 200, f"vocab companion route must exist by derivation — got {st}: {json.dumps(body)[:200]}")

    def test_02_graph_list_route_exists(self):
        st, body = _request(self.port, "GET", f"/api/v1/entities/{GRAPH}/list")
        self.assertEqual(st, 200, f"graph companion route must exist by derivation — got {st}: {json.dumps(body)[:200]}")

    def test_03_create_vocab_row_through_the_wire(self):
        st, body = self._create_vocab(f"gdpr-{SUFFIX}", "gdpr_request", sort=1)
        self.assertEqual(st, 201, f"wire create must land — got {st}: {json.dumps(body)[:200]}")
        ent = body.get("entity", body)
        self.assertEqual(ent.get("code"), f"gdpr-{SUFFIX}")
        self.assertEqual(ent.get("label_key"), "gdpr_request")
        self.assertEqual(ent.get("sort"), 1)
        self.assertIn("uuid", ent)

    def test_04_create_validators_fail_closed(self):
        st, body = _request(self.port, "POST", f"/api/v1/entities/{VOCAB}", {"entity": {"label_key": "no_code"}})
        self.assertEqual(st, 400, f"missing code must refuse 400 — got {st}")
        st, body = _request(self.port, "POST", f"/api/v1/entities/{VOCAB}", {"entity": {"code": f"x-{SUFFIX}", "label_key": "y", "bogus": 1}})
        self.assertEqual(st, 400, f"unknown field must refuse 400 — got {st}")
        st, body = _request(self.port, "POST", f"/api/v1/entities/{VOCAB}", {"translations": {}, "entity": {"code": f"x-{SUFFIX}", "label_key": "y"}})
        self.assertEqual(st, 400, f"translations sibling must refuse 400 — got {st}")

    def test_05_create_graph_row_through_the_wire(self):
        st, body = self._create_graph(f"g-{SUFFIX}", {"kind": "all"})
        self.assertEqual(st, 201, f"graph wire create must land — got {st}: {json.dumps(body)[:200]}")
        ent = body.get("entity", body)
        self.assertEqual(ent.get("value"), {"kind": "all"})
        self.assertIsNone(ent.get("condition"))

    def test_06_wire_seeded_vocabulary_drives_enforcement(self):
        st, body = self._create_vocab(f"gdpr-{SUFFIX}", "gdpr_request")
        self.assertEqual(st, 201)
        st, body = self._create_graph(f"g-{SUFFIX}", {"kind": "all"})
        self.assertEqual(st, 201)
        uuid_value, version = self._seed_item("t6")
        st, body = _request(self.port, "DELETE", f"/api/v1/entities/test_item/{uuid_value}?version={version}")
        self.assertEqual(st, 400, f"wire-seeded mandate must refuse the reasonless delete — got {st}: {json.dumps(body)[:200]}")

    def test_07_anti_orphan_single_last_row(self):
        st, body = self._create_vocab(f"only-{SUFFIX}", "gdpr_request")
        self.assertEqual(st, 201)
        ent = body.get("entity", body)
        st, body = self._create_graph(f"g-{SUFFIX}", {"kind": "all"})
        self.assertEqual(st, 201)
        row = self.conn.execute("SELECT version FROM py_boilerplate.test_items_deleted_at_reasons WHERE uuid = %s", (ent["uuid"],)).fetchone()
        st, body = _request(self.port, "DELETE", f"/api/v1/entities/{VOCAB}/{ent['uuid']}?version={row[0]}")
        self.assertEqual(st, 400, f"orphaning deletion must refuse 400 — got {st}: {json.dumps(body)[:200]}")
        detail = json.dumps(body)
        self.assertIn("ERR14", detail, f"the typed code must ride the wire — got {detail[:200]}")
        survivors = [r for r in self._vocab_rows() if r.get("uuid") == ent["uuid"]]
        self.assertEqual(len(survivors), 1, "the refused row must survive")

    def test_08_legitimate_pruning_passes(self):
        st, body = self._create_vocab(f"one-{SUFFIX}", "gdpr_request")
        self.assertEqual(st, 201)
        victim = body.get("entity", body)
        st, body = self._create_vocab(f"two-{SUFFIX}", "duplicate")
        self.assertEqual(st, 201)
        st, body = self._create_graph(f"g-{SUFFIX}", {"kind": "all"})
        self.assertEqual(st, 201)
        row = self.conn.execute("SELECT version FROM py_boilerplate.test_items_deleted_at_reasons WHERE uuid = %s", (victim["uuid"],)).fetchone()
        st, body = _request(self.port, "DELETE", f"/api/v1/entities/{VOCAB}/{victim['uuid']}?version={row[0]}")
        self.assertEqual(st, 200, f"pruning with a surviving sibling must pass — got {st}: {json.dumps(body)[:200]}")

    def test_09_anti_orphan_fixed_path(self):
        st, body = self._create_vocab(f"fixed-{SUFFIX}", "gdpr_request")
        self.assertEqual(st, 201)
        victim = body.get("entity", body)
        # a second UNRELATED row exists — the all-graph would survive, but
        # the FIXED path points exactly at the victim
        st, body = self._create_vocab(f"other-{SUFFIX}", "duplicate")
        self.assertEqual(st, 201)
        st, body = self._create_graph(f"g-{SUFFIX}", {"kind": "fixed", "reason": victim["uuid"]})
        self.assertEqual(st, 201)
        row = self.conn.execute("SELECT version FROM py_boilerplate.test_items_deleted_at_reasons WHERE uuid = %s", (victim["uuid"],)).fetchone()
        st, body = _request(self.port, "DELETE", f"/api/v1/entities/{VOCAB}/{victim['uuid']}?version={row[0]}")
        self.assertEqual(st, 400, f"deleting the fixed reason must refuse 400 — got {st}: {json.dumps(body)[:200]}")

    def test_10_anti_orphan_bulk_all_or_nothing(self):
        uuids = []
        for tag in ("b1", "b2"):
            st, body = self._create_vocab(f"{tag}-{SUFFIX}", f"label_{tag}")
            self.assertEqual(st, 201)
            ent = body.get("entity", body)
            row = self.conn.execute("SELECT version FROM py_boilerplate.test_items_deleted_at_reasons WHERE uuid = %s", (ent["uuid"],)).fetchone()
            uuids.append({"uuid": ent["uuid"], "version": row[0]})
        st, body = self._create_graph(f"g-{SUFFIX}", {"kind": "all"})
        self.assertEqual(st, 201)
        st, body = _request(self.port, "POST", f"/api/v1/entities/{VOCAB}/bulk-delete", {"items": uuids})
        self.assertIn(st, (400, 409), f"orphaning bulk delete must be refused — got {st}: {json.dumps(body)[:200]}")
        self.assertEqual(len(self._vocab_rows()), 2, "nothing may be deleted — all-or-nothing")

    def test_11_update_validators(self):
        st, body = self._create_vocab(f"upd-{SUFFIX}", "gdpr_request")
        self.assertEqual(st, 201)
        ent = body.get("entity", body)
        st, body = _request(self.port, "PUT", f"/api/v1/entities/{VOCAB}/{ent['uuid']}", {"entity": {"label_key": "new_label"}})
        self.assertEqual(st, 400, f"missing version must refuse 400 — got {st}: {json.dumps(body)[:200]}")
        row = self.conn.execute("SELECT version FROM py_boilerplate.test_items_deleted_at_reasons WHERE uuid = %s", (ent["uuid"],)).fetchone()
        st, body = _request(self.port, "PUT", f"/api/v1/entities/{VOCAB}/{ent['uuid']}", {"entity": {"bogus": 1, "version": row[0]}})
        self.assertEqual(st, 400, f"unknown field must refuse 400 — got {st}")


if __name__ == "__main__":
    unittest.main()
