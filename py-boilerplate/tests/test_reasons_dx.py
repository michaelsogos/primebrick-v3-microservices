"""W-RSN.1 spec — motivated deletion end-user framed: the write path enforces
the reason contract, never silently.

What this is about, end-user framed: the compliance officer configures a
deletion-reason vocabulary (gdpr_request, duplicate, ...) and a graph of
rules — "when a row is deleted, the user MUST say why" (or "the system
writes the reason itself", or "no reason is ever asked"). The reference
contract says the write path ENFORCES that configuration on every delete
and restore, single or bulk: a mandated-missing reason refuses the write
with a typed 400, a foreign reason (outside the active vocabulary) is
rejected, a fixed rule enriches the write silently, and the reason rides
the SAME statement — the row carries it physically, and a restored row
never keeps a stale reason. Python before this wave: the wire ACCEPTS
reasons[deleted_at]=... and silently DROPS them — every mandate is broken
by construction. This spec measures the contract through the real HTTP
wire of a booted brick against the real database — nothing mocked.

Fixture doctrine: the companion tables ({table}_{field}_reasons vocabulary
+ {table}_{field}_reason_graphs graph) are bootstrapped here with raw SQL
IF MISSING — the write path reads tables regardless of who creates them;
the implementation ships the canonical DDL patch separately. The spec owns
fixture data, never the canonical schema.

Contract measured:
1. mandated-missing — ask-all catch-all graph: delete without a reason is
   refused 400, the row stays alive;
2. foreign — a reason outside the active vocabulary is rejected 400;
3. happy ask — a valid reason label lands the write; the row physically
   carries it in deleted_at_reason;
4. restore auto-null — the restored row carries NULL reason (never a stale
   transition reason on a live row);
5. fixed enrichment — a fixed graph verdict writes the reason point-blank:
   delete WITHOUT any reason succeeds and the row carries the fixed label;
6. none refusal — a none verdict refuses a PROVIDED reason 400 (never
   silently dropped);
7. unbound key — reasons[note]=x names no binding: 400 fail-closed, never
   a silent no-op;
8. empty graph — no graph rows at all: the implicit null default, the
   delete works reasonless (a freshly deployed graph breaks nothing);
9. bulk family — bulk delete rides the same enforcement (mandated-missing
   refuses the whole batch, nothing lands).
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
import uuid as uuid_mod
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

SUFFIX = f"rsn{int(time.time() * 1000) % 10_000_000}"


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


def _ddl(conn):
    """Idempotent fixture bootstrap — the companion shape the derivation
    would produce: vocabulary (uuid, sort, label_key, deleted_at) and graph
    (uuid, sort, condition jsonb nullable, value jsonb, deleted_at), plus
    the physical reason column on the base table. IF NOT EXISTS throughout:
    the implementation's canonical patch wins whenever present."""
    with conn.transaction():
        conn.execute("ALTER TABLE boilerplate.test_items ADD COLUMN IF NOT EXISTS deleted_at_reason varchar(100)")
        conn.execute(
            """CREATE TABLE IF NOT EXISTS boilerplate.test_items_deleted_at_reasons (
                 uuid uuid PRIMARY KEY,
                 sort int NOT NULL DEFAULT 0,
                 label_key varchar(100) NOT NULL,
                 created_at timestamptz,
                 created_by varchar(120),
                 updated_at timestamptz,
                 updated_by varchar(120),
                 deleted_at timestamptz,
                 deleted_by varchar(120)
               )"""
        )
        conn.execute(
            """CREATE TABLE IF NOT EXISTS boilerplate.test_items_deleted_at_reason_graphs (
                 uuid uuid PRIMARY KEY,
                 sort int NOT NULL DEFAULT 0,
                 condition jsonb,
                 value jsonb NOT NULL,
                 created_at timestamptz,
                 created_by varchar(120),
                 updated_at timestamptz,
                 updated_by varchar(120),
                 deleted_at timestamptz,
                 deleted_by varchar(120)
               )"""
        )


def _reset_graph(conn):
    with conn.transaction():
        conn.execute("DELETE FROM boilerplate.test_items_deleted_at_reason_graphs")
        conn.execute("DELETE FROM boilerplate.test_items_deleted_at_reasons")


def _seed_vocab(conn, labels):
    """labels: list of (sort, label_key) — returns {label_key: uuid}."""
    out = {}
    with conn.transaction():
        for sort, label in labels:
            u = str(uuid_mod.uuid4())
            conn.execute(
                "INSERT INTO boilerplate.test_items_deleted_at_reasons (uuid, sort, label_key) VALUES (%s, %s, %s)",
                (u, sort, label),
            )
            out[label] = u
    return out


def _seed_graph(conn, rows):
    """rows: list of (sort, condition-or-None, value-dict)."""
    with conn.transaction():
        for sort, condition, value in rows:
            conn.execute(
                "INSERT INTO boilerplate.test_items_deleted_at_reason_graphs (uuid, sort, condition, value) VALUES (%s, %s, %s::jsonb, %s::jsonb)",
                (str(uuid_mod.uuid4()), sort, json.dumps(condition) if condition is not None else None, json.dumps(value)),
            )


class TestReasons(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import boilerplate.dal as brick_dal
        from boilerplate.service_routes import build_route_handler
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
            return await create_http_server(
                port=cls.port,
                service_name="reasonspec",
                route_handler=build_route_handler(),
                internal_provenance="off",
            )

        cls.server = cls.loop.run_until_complete(boot())
        cls._thread = threading.Thread(target=cls.loop.run_forever, daemon=True)
        cls._thread.start()
        # fixture bootstrap through a dedicated test-scaffolding connection —
        # never the brick's shared one: the spec owns fixture data lifecycle.
        import psycopg

        cls.conn = psycopg.connect(
            "postgresql://primebrick:primebrick_dev@postgres:5432/primebrick", autocommit=True
        )
        _ddl(cls.conn)

    @classmethod
    def tearDownClass(cls):
        # fixture-data lifecycle discipline: the companion tables are
        # ENTITY-WIDE configuration in the SHARED dev database — residue
        # from this spec would impose mandates on every other spec and on
        # the live brick (measured: a leftover catch-all ask graph refuses
        # every delete suite-wide). The spec owns fixture data lifecycle —
        # leaves the shared surface exactly as found.
        try:
            _reset_graph(cls.conn)
        except Exception:
            pass
        try:
            cls.loop.call_soon_threadsafe(cls.loop.stop)
        except Exception:
            pass

    def setUp(self):
        _reset_graph(self.conn)

    # ── helpers ──────────────────────────────────────────────────────────

    def _seed_row(self, tag):
        name = f"rsn-{tag}-{SUFFIX}-{uuid_mod.uuid4().hex[:6]}"
        st, body = _request(self.port, "POST", "/api/v1/entities/test_item", {"entity": {"name": name, "enabled": True}})
        self.assertEqual(st, 201, f"seed create failed: {st} {body}")
        entity = body.get("entity", body)
        return entity.get("uuid"), name

    def _row_version(self, uuid_value):
        st, body = _request(self.port, "GET", f"/api/v1/entities/test_item/{uuid_value}")
        self.assertEqual(st, 200, f"get failed: {body}")
        entity = body.get("entity", body)
        return entity.get("version")

    def _delete(self, uuid_value, version, reasons_qs=""):
        qs = f"version={version}" + (f"&{reasons_qs}" if reasons_qs else "")
        return _request(self.port, "DELETE", f"/api/v1/entities/test_item/{uuid_value}?{qs}")

    def _reason_column(self, uuid_value):
        row = self.conn.execute(
            "SELECT deleted_at_reason FROM boilerplate.test_items WHERE uuid = %s", (uuid_value,)
        ).fetchone()
        return row[0] if row else "<missing>"

    def _alive(self, uuid_value):
        row = self.conn.execute(
            "SELECT deleted_at FROM boilerplate.test_items WHERE uuid = %s", (uuid_value,)
        ).fetchone()
        return row is not None and row[0] is None

    # ── the contract ─────────────────────────────────────────────────────

    def test_01_mandated_missing_refused(self):
        vocab = _seed_vocab(self.conn, [(0, "gdpr_request"), (1, "duplicate")])
        _seed_graph(self.conn, [(0, None, {"kind": "all"})])
        uuid_value, _ = self._seed_row("t1")
        version = self._row_version(uuid_value)
        st, body = self._delete(uuid_value, version)
        self.assertEqual(st, 400, f"mandated-missing delete must refuse 400 — got {st}: {json.dumps(body)[:200]}")
        self.assertTrue(self._alive(uuid_value), "the refused delete must never land — the row is still alive")

    def test_02_foreign_reason_rejected(self):
        vocab = _seed_vocab(self.conn, [(0, "gdpr_request"), (1, "duplicate")])
        _seed_graph(self.conn, [(0, None, {"kind": "all"})])
        uuid_value, _ = self._seed_row("t2")
        version = self._row_version(uuid_value)
        qs = urllib.parse.urlencode({"reasons[deleted_at]": "invented_not_in_vocab"})
        st, body = self._delete(uuid_value, version, qs)
        self.assertEqual(st, 400, f"foreign reason must be rejected 400 — got {st}: {json.dumps(body)[:200]}")
        self.assertTrue(self._alive(uuid_value))

    def test_03_valid_reason_lands_and_stamps(self):
        vocab = _seed_vocab(self.conn, [(0, "gdpr_request"), (1, "duplicate")])
        _seed_graph(self.conn, [(0, None, {"kind": "all"})])
        uuid_value, _ = self._seed_row("t3")
        version = self._row_version(uuid_value)
        qs = urllib.parse.urlencode({"reasons[deleted_at]": "gdpr_request"})
        st, body = self._delete(uuid_value, version, qs)
        self.assertEqual(st, 200, f"valid reason delete must land — got {st}: {json.dumps(body)[:200]}")
        self.assertFalse(self._alive(uuid_value))
        self.assertEqual(
            self._reason_column(uuid_value),
            "gdpr_request",
            "the row must physically carry the reason label_key in deleted_at_reason",
        )

    def test_04_restore_auto_nulls_the_reason(self):
        vocab = _seed_vocab(self.conn, [(0, "gdpr_request"), (1, "duplicate")])
        # conditional graph — the ask mandate binds ONLY the delete
        # destination (deleted_at becomes non-null); the restore destination
        # (deleted_at null) matches nothing, falls to the implicit null
        # default → verdict none → the restore lands reasonless and the
        # auto-null semantics can be measured. A catch-all ask graph would
        # mandate the restore too — by reference design, the graph evaluates
        # the DESTINATION STATE, never the operation type.
        _seed_graph(self.conn, [(0, {"field": "deleted_at", "op": "IS NOT NULL"}, {"kind": "all"})])
        uuid_value, _ = self._seed_row("t4")
        version = self._row_version(uuid_value)
        qs = urllib.parse.urlencode({"reasons[deleted_at]": "duplicate"})
        st, _ = self._delete(uuid_value, version, qs)
        self.assertEqual(st, 200)
        self.assertEqual(self._reason_column(uuid_value), "duplicate")
        # restore — no reason rides; the column must null in the same statement
        row = self.conn.execute("SELECT version FROM boilerplate.test_items WHERE uuid = %s", (uuid_value,)).fetchone()
        st, body = _request(self.port, "POST", f"/api/v1/entities/test_item/{uuid_value}/restore?version={row[0]}")
        self.assertEqual(st, 200, f"restore must land — got {st}: {json.dumps(body)[:200]}")
        self.assertTrue(self._alive(uuid_value))
        self.assertIsNone(
            self._reason_column(uuid_value),
            "a live row never carries a stale transition reason — the column auto-nulls on restore",
        )

    def test_05_fixed_verdict_enriches_silently(self):
        vocab = _seed_vocab(self.conn, [(0, "gdpr_request"), (1, "duplicate")])
        _seed_graph(self.conn, [(0, None, {"kind": "fixed", "reason": vocab["gdpr_request"]})])
        uuid_value, _ = self._seed_row("t5")
        version = self._row_version(uuid_value)
        st, body = self._delete(uuid_value, version)  # NO reason provided
        self.assertEqual(st, 200, f"fixed verdict must land reasonless — got {st}: {json.dumps(body)[:200]}")
        self.assertEqual(
            self._reason_column(uuid_value),
            "gdpr_request",
            "the fixed reason rides the write regardless of input — silent enrichment",
        )

    def test_06_none_verdict_refuses_provided_reason(self):
        vocab = _seed_vocab(self.conn, [(0, "gdpr_request")])
        _seed_graph(self.conn, [(0, None, {"kind": "none"})])
        uuid_value, _ = self._seed_row("t6")
        version = self._row_version(uuid_value)
        qs = urllib.parse.urlencode({"reasons[deleted_at]": "gdpr_request"})
        st, body = self._delete(uuid_value, version, qs)
        self.assertEqual(st, 400, f"none-verdict must refuse a provided reason — got {st}: {json.dumps(body)[:200]}")
        self.assertTrue(self._alive(uuid_value))
        # and reasonless deletion under none lands fine
        version = self._row_version(uuid_value)
        st, body = self._delete(uuid_value, version)
        self.assertEqual(st, 200, f"none-verdict reasonless delete must land — got {st}")

    def test_07_unbound_reason_key_fail_closed(self):
        _seed_graph(self.conn, [(0, None, {"kind": "all"})])
        uuid_value, _ = self._seed_row("t7")
        version = self._row_version(uuid_value)
        qs = urllib.parse.urlencode({"reasons[note]": "anything"})
        st, body = self._delete(uuid_value, version, qs)
        self.assertEqual(st, 400, f"unbound reasons key must fail closed 400 — got {st}: {json.dumps(body)[:200]}")
        self.assertTrue(self._alive(uuid_value))

    def test_08_empty_graph_breaks_nothing(self):
        # no vocab, no graph rows at all — the implicit null default
        uuid_value, _ = self._seed_row("t8")
        version = self._row_version(uuid_value)
        st, body = self._delete(uuid_value, version)
        self.assertEqual(st, 200, f"empty graph must never block a reasonless delete — got {st}: {json.dumps(body)[:200]}")
        self.assertFalse(self._alive(uuid_value))

    def test_09_bulk_delete_same_enforcement(self):
        vocab = _seed_vocab(self.conn, [(0, "gdpr_request")])
        _seed_graph(self.conn, [(0, None, {"kind": "all"})])
        u1, _ = self._seed_row("t9a")
        u2, _ = self._seed_row("t9b")
        items = []
        for u in (u1, u2):
            row = self.conn.execute("SELECT version FROM boilerplate.test_items WHERE uuid = %s", (u,)).fetchone()
            items.append({"uuid": u, "version": row[0]})
        # mandated-missing: no reasons on the query — the whole batch refused
        st, body = _request(self.port, "POST", "/api/v1/entities/test_item/bulk-delete", {"items": items})
        self.assertEqual(st, 400, f"bulk mandated-missing must refuse 400 — got {st}: {json.dumps(body)[:200]}")
        self.assertTrue(self._alive(u1) and self._alive(u2), "atomicity — no row lands from the refused batch")
        # with the valid reason on the query — the batch lands stamped
        qs = urllib.parse.urlencode({"reasons[deleted_at]": "gdpr_request"})
        st, body = _request(self.port, "POST", f"/api/v1/entities/test_item/bulk-delete?{qs}", {"items": items})
        self.assertEqual(st, 200, f"bulk with valid reason must land — got {st}: {json.dumps(body)[:200]}")
        self.assertEqual(self._reason_column(u1), "gdpr_request")
        self.assertEqual(self._reason_column(u2), "gdpr_request")


if __name__ == "__main__":
    unittest.main()
