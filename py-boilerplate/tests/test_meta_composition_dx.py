"""W-META.1 spec — the served entity meta is the COMPOSED wire meta.

End-user encoding: a frontend consuming `GET /api/v1/entities/test_item/meta`
on a python brick must receive the SAME composed contract the TS reference
serves — never the bare authored fragment. Today the brick serves the fragment
naked: zero audit columns, zero secret_note, zero derived facts — the frontend
cannot render what the meta never declares.

The measured chain is the REAL production wiring: `build_route_handler()` —
the exact object the brick's __main__ serves — booted in-process through
create_http_server, hit over real HTTP. The one documented delta:
`internal_provenance="off"` instead of production `"enforce"` — the
proof-of-possession traversal is NOT this wave's measured surface (it is
measured live, signed, in the prova del 9); cleartext x-user headers are the
dev-mode identity channel the gate passes through untouched when provenance
is off.

Expectations mirror the reference byte-contract measured in the
entity-meta-merge golden (merge/secured-* family, W-META.1 extraction):
- the canonical audit+deletable family auto-derived, canonical order bands
- uuid pinned: order -1, sticky, hidden-by-default
- secret_note DECLARED in the fragment (the customer_consents authoring
  pattern): facts served (secured:true, hot:false), every query flag forced
  false explicitly — ciphertext carries no query power
- audit actor columns serve the lazy ref shape + audit.actors vocabulary
- the display_field write contract (nullable:false, min_length derived)
- constant defaultSql surfaces as the served default prefill
"""

import asyncio
import json
import sys
import unittest
import urllib.request
import urllib.error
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


def _free_port():
    import socket

    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _column(meta, key):
    for col in meta.get("columns", []):
        if col.get("key") == key:
            return col
    return None


class TestMetaCompositionWire(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from py_boilerplate.service_routes import build_route_handler
        from primebrick_sdk.auth_config import init_auth_config, load_auth_config

        # boot wiring mirror — create_microservice does init+load in production
        # (step 5); the config CONTENT (header-name overrides) is not the
        # measured surface, so the spec feeds the empty-shape port: every
        # consumer falls back to the default header vocabulary.
        class _AuthConfigStub:
            async def load(self):
                return {}

        init_auth_config(_AuthConfigStub())

        cls.port = _free_port()
        cls.loop = asyncio.new_event_loop()

        async def boot():
            await load_auth_config()
            return await create_http_server(
                port=cls.port,
                service_name="metaspec",
                route_handler=build_route_handler(),
                # documented delta from production ("enforce"): the signature
                # traversal is not the measured surface here — it is measured
                # signed in the live prova del 9.
                internal_provenance="off",
            )

        cls.server = cls.loop.run_until_complete(boot())
        import threading

        cls._thread = threading.Thread(target=cls.loop.run_forever, daemon=True)
        cls._thread.start()

    @classmethod
    def tearDownClass(cls):
        try:
            cls.loop.call_soon_threadsafe(cls.loop.stop)
            cls._thread.join(timeout=3)
        except Exception:
            pass

    def hit_meta(self):
        url = f"http://127.0.0.1:{self.port}/api/v1/entities/test_item/meta"
        req = urllib.request.Request(url, headers={"x-user-id": "00000000-0000-0000-0000-0000000000aa"})
        try:
            with urllib.request.urlopen(req, timeout=8) as res:
                return res.status, json.loads(res.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def test_meta_wire_status_and_envelope(self):
        status, meta = self.hit_meta()
        self.assertEqual(status, 200, f"meta route must answer 200 — got {status}: {meta}")
        self.assertEqual(meta.get("entity"), "test_item")
        # the authored table config travels verbatim through the merge
        self.assertEqual((meta.get("table") or {}).get("default_page_size"), 25)

    def test_audit_family_auto_derived_with_canonical_bands(self):
        status, meta = self.hit_meta()
        self.assertEqual(status, 200)
        # the audit accordion sequence — extras → created pair → updated pair
        # → deleted pair → version-last (column-constraints.ts rank table)
        expectations = {
            "created_by": 2100,
            "created_at": 2110,
            "updated_by": 2120,
            "updated_at": 2130,
            "deleted_by": 2140,
            "deleted_at": 2150,
            "version": 2900,
        }
        missing = []
        for key, order in expectations.items():
            col = _column(meta, key)
            if col is None:
                missing.append(f"{key}: absent from the served meta")
            elif col.get("order") != order:
                missing.append(f"{key}: order want {order} got {col.get('order')}")
            elif col.get("audited") is not True:
                missing.append(f"{key}: audited flag want True got {col.get('audited')}")
        self.assertEqual(missing, [], "\n".join(missing))

    def test_uuid_identity_pin(self):
        status, meta = self.hit_meta()
        self.assertEqual(status, 200)
        uuid_col = _column(meta, "uuid")
        self.assertIsNotNone(uuid_col, "uuid absent from the served meta")
        self.assertEqual(uuid_col.get("order"), -1)
        self.assertEqual(uuid_col.get("sticky"), True)
        self.assertEqual(uuid_col.get("default_visible"), False)

    def test_secret_note_secured_facts_and_query_power_off(self):
        """The FLE end-user contract: the cold-secured column is SERVED (the
        FE renders it on the single-row surface) with the class facts explicit
        and every query flag forced false — ciphertext carries no query power."""
        status, meta = self.hit_meta()
        self.assertEqual(status, 200)
        col = _column(meta, "secret_note")
        self.assertIsNotNone(col, "secret_note absent from the served meta — the FLE circle never closes for the FE")
        facts = {k: col.get(k) for k in ("secured", "hot", "sortable", "filterable", "searchable")}
        want = {"secured": True, "hot": False, "sortable": False, "filterable": False, "searchable": False}
        self.assertEqual(facts, want, f"secret_note served facts drift: {facts}")

    def test_audit_actor_lazy_ref_and_vocabulary(self):
        status, meta = self.hit_meta()
        self.assertEqual(status, 200)
        created_by = _column(meta, "created_by")
        self.assertIsNotNone(created_by)
        self.assertEqual(created_by.get("type"), "ref")
        self.assertEqual(created_by.get("options_source"), "audit.actors")
        ref = created_by.get("ref") or {}
        self.assertEqual(
            ref,
            {"entity_field": "created_by_ref_entity", "key_field": "created_by_ref_key"},
            f"audit actors serve the LAZY ref shape (system:<code> writers resolve per-row) — got {ref}",
        )

    def test_display_field_write_contract_and_constant_default(self):
        status, meta = self.hit_meta()
        self.assertEqual(status, 200)
        name = _column(meta, "name")
        self.assertIsNotNone(name)
        self.assertEqual(name.get("nullable"), False, "display_field write contract: nullable:false served")
        self.assertEqual(name.get("min_length"), 5, "display_field write contract: min_length 5 derived")
        self.assertEqual(name.get("max_length"), 120, "the class length wins over the 255 write-contract fallback")
        enabled = _column(meta, "enabled")
        self.assertIsNotNone(enabled)
        self.assertEqual(enabled.get("default"), True, "constant defaultSql surfaces as the create-surface prefill")
        self.assertEqual(enabled.get("db_default"), True)

    def test_derived_pg_types_injected(self):
        status, meta = self.hit_meta()
        self.assertEqual(status, 200)
        for key, pg in (("name", "varchar(120)"), ("note", "text"), ("enabled", "boolean")):
            col = _column(meta, key)
            self.assertIsNotNone(col, f"{key} absent")
            self.assertEqual(
                col.get("pg_type"), pg, f"{key}: pg_type want {pg!r} got {col.get('pg_type')!r} — derivation never ran"
            )


if __name__ == "__main__":
    unittest.main()
