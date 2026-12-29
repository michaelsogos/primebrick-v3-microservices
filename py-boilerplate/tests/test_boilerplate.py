"""py_boilerplate self-check — proves the template's own wiring is real.

Mirror of the TS py_boilerplate `src/__tests__/py_boilerplate.test.ts` (the
platform precedent: construction-time specs travel with the template into
every clone). No DB/NATS needed: these tests exercise construction-time
contracts only — the same guarantee a build gives, plus spec shape.
They must pass in the template AND in every clone after rename.

Run with:  python -m unittest discover tests   (from the brick root)
"""

import sys
import unittest
from pathlib import Path

# sibling-checkout source resolution — same pattern as __main__.py:
# the brick consumes the product libraries from their workspace checkouts.
# candidate roots: host checkout shape (workspace root) and container shape
# (/libs baked into the dev image, PYTHONPATH pre-wired). Inserts happen only
# for paths that provably exist — wrong-shape candidates are silently skipped.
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


class TestBoilerplateWiring(unittest.TestCase):
    def test_entity_registry_carries_test_item_and_config_entry(self):
        from py_boilerplate.entities import ENTITY_REGISTRY

        names = []
        for entry in ENTITY_REGISTRY:
            names.append(getattr(entry, "entity_class", None) or getattr(entry, "entity", None))
        self.assertTrue(any("TestItem" in str(n) or "test_item" in str(n) for n in names), f"test_item missing from registry: {names}")
        self.assertTrue(any("ConfigEntry" in str(n) or "config_entry" in str(n) for n in names), f"config_entry missing from registry: {names}")

    def test_service_construction_is_io_free(self):
        # the service factory must construct without a live dal — connections
        # resolve lazily at first use (mirror of the TS lazy getDal doctrine).
        from py_boilerplate.services.test_items import make_test_items_service

        try:
            service = make_test_items_service()
        except Exception as exc:  # noqa: BLE001 — any throw here is a wiring defect
            self.fail(f"service construction must be I/O-free, raised: {exc}")
        self.assertIsNotNone(service)

    def test_meta_fragment_targets_entity_and_namespace(self):
        from py_boilerplate.service_routes import BOILERPLATE_ENTITY_DECLS

        decl = next((d for d in BOILERPLATE_ENTITY_DECLS if d.entity_name == "test_item"), None)
        self.assertIsNotNone(decl, "test_item declaration missing")
        meta = decl.meta
        # entities_ns is the namespace ROOT — mirror of the TS testItemMeta:
        # the FE composes `py_boilerplate.entities.*` from it, never a deeper path.
        self.assertEqual(meta.get("entities_ns"), "py_boilerplate")
        keys = [c["key"] for c in meta.get("columns", [])]
        # declared columns lead (W-META.1: secret_note authored, the merge
        # composes); audit/soft-delete columns are auto-derived by the merge
        # machinery, never hand-written in the fragment.
        self.assertEqual(keys[:4], ["name", "note", "enabled", "secret_note"])

    def test_route_handler_carries_openapi_with_entity_and_action_paths(self):
        from py_boilerplate.service_routes import build_route_handler

        handler = build_route_handler()
        spec = getattr(handler, "spec", None)
        self.assertIsNotNone(spec, "route handler carries no built OpenAPI spec — one-declaration doctrine broken")
        self.assertTrue(spec.get("openapi"), "openapi version field missing")
        paths = list((spec.get("paths") or {}).keys())
        self.assertTrue(any("/entities/test_item" in p for p in paths), f"entity paths missing: {paths}")
        # template parity actions (user decision 2026-12-18, plan §13.71a):
        # the clone inherits a working RPC example surface exactly like TS.
        self.assertIn("/api/v1/actions/test-ping", paths, f"test-ping action missing: {paths}")
        self.assertIn("/api/v1/actions/test-echo", paths, f"test-echo action missing: {paths}")

    def test_action_routes_require_user_auth(self):
        from py_boilerplate.test_actions import TEST_ACTION_ROUTES

        self.assertTrue(len(TEST_ACTION_ROUTES) >= 2, "the template must carry the two example actions (ping + echo)")
        for route in TEST_ACTION_ROUTES:
            auth = getattr(route, "auth", None) or (route.get("auth") if isinstance(route, dict) else None) or "user"
            self.assertEqual(auth, "user", f"action {route} must require user auth — none public")
            perms = getattr(route, "permissions", None) or (route.get("permissions") if isinstance(route, dict) else None)
            self.assertTrue(perms and len(perms) > 0, f"action route missing permissions: {route}")


if __name__ == "__main__":
    unittest.main()
