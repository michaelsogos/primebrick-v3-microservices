"""py-release-verify probe — the pip consumer's end-user truth.

Runs INSIDE a clean python:3.13-slim container after installing the three
libs from the PUBLIC PyPI. Every assertion is a behavior or artifact truth
the published release must carry — the surfaces that develop absorbed after
3.0.3 — the certification machinery above all (the train purpose). Exit 1 with the failing assertion named, never a bare error."""

import asyncio
import sys

failures = []


def check(name, fn):
    try:
        fn()
        print(f"PASS {name}")
    except Exception as e:
        failures.append(name)
        print(f"FAIL {name}: {str(e)[:200]}")


def versions_are_the_release():
    import importlib.metadata as md
    for dist in ("primebrick-core", "primebrick-dal", "primebrick-sdk"):
        v = md.version(dist)
        assert v == "3.0.4", f"{dist} is {v}, expected 3.0.4"


def ed25519_roundtrip():
    from primebrick_core.ed25519 import sign, verify, derive_public
    seed = bytes(range(32))
    msg = b"primebrick"
    sig = sign(seed, msg)
    pub = derive_public(seed)
    assert verify(pub, msg, sig) is True, "valid signature must verify"
    assert verify(pub, b"tampered", sig) is False, "tampered message must never verify"


def tombstone_exact_shape():
    from primebrick_sdk.entity_router import EXPORT_CHANNEL_MIGRATED_BODY as body
    assert list(body.keys()) == ["type", "title", "status", "detail", "internal_code"], f"key order drifted: {list(body.keys())}"
    assert body["type"] == "https://primebrick.io/errors/export-channel-migrated"
    assert body["status"] == 405
    assert body["internal_code"] == "EXPORT_CHANNEL_MIGRATED"
    assert "POST this same path" in body["detail"]


def tri_state_failure_is_none():
    """THE discriminating probe: a dead transport must produce None (3.0.2),
    never {} (the 3.0.1 dead form — indistinguishable from downloaded empty
    truth, the config-wipe debt)."""
    from primebrick_sdk.shared_config import fetch_shared_config

    class DeadNc:
        def request(self, *a, **k):
            raise ConnectionError("fixture dead transport")

    result = asyncio.run(fetch_shared_config(DeadNc(), None))
    assert result is None, f"failure must be None (tri-state), got {result!r} — the empty-dict dead form"


def machine_actor_grammar():
    from primebrick_sdk.api_key import verify_api_key, hash_api_key

    class FakePort:
        async def find_by_hash(self, h):
            return {
                "uuid": "12345678-1234-1234-1234-123456789abc",
                "permissions": [],
                "is_active": True,
                "is_system": False,
                "name": "fixture-machine",
                "expires_at": None,
            }

    key = "pbk_fixture-key"
    headers = {"authorization": f"apikey {key}"}
    actor = asyncio.run(verify_api_key(headers, FakePort()))
    assert actor is not None, "a matching key must resolve"
    assert actor["id"].startswith("machine:"), f"actor grammar must be machine:<uuid>, got {actor['id']} — the apikey: dead form"


def org_team_serialization():
    from primebrick_sdk.auth_user_serializer import serialize_auth_user_to_headers
    user = {
        "id": "u1", "idp_code": "x", "email": "a@b.c", "name": "n",
        "roles": [], "permissions": [], "is_admin": False, "is_system": False,
        "org_uuid": "org-1", "team_uuids": ["t1", "t2"],
    }
    headers = serialize_auth_user_to_headers(user, {"mode": "GATEWAY", "gateway": {"headers": {}}})
    assert headers.get("x-user-org-uuid") == "org-1", f"org header missing: production TEAM_* bug — got {sorted(headers)}"
    assert "x-user-team-uuids" in headers, "team header missing — the silently-false TEAM_* production bug"


def canonical_json_byte_form():
    """canonical-json is THE certification substrate (the manifest signature
    scheme rides it): key sorting is contractual byte-level truth."""
    from primebrick_core.canonical_json import canonical_json
    assert canonical_json({"b": 1, "a": 2}) == '{"a":2,"b":1}', "object keys must serialize sorted — the byte-exact contract"
    assert canonical_json([True, None, "x"]) == '[true,null,"x"]', "scalar array byte form drifted"


def runtime_identity_persists():
    """The wave-6 end-user truth: a brick that boots twice in the same state
    dir IS the same identity — the private volume carries who it is."""
    import tempfile
    from primebrick_sdk.runtime_identity import load_or_generate_runtime_keypair
    with tempfile.TemporaryDirectory() as d:
        first = load_or_generate_runtime_keypair(state_dir=d, module_code="probe-brick")
        second = load_or_generate_runtime_keypair(state_dir=d, module_code="probe-brick")
    assert first["public_key_spki_base64"] == second["public_key_spki_base64"], "identity changed across boots — persistence broken"
    assert second["persistence"] == "adopted-existing", f"second boot must adopt the persisted identity, got {second['persistence']}"


def enrollment_keypair_deterministic():
    """The seed IS the identity: same seed, same public key, same fingerprint —
    the cross-language contract the golden corpus measures."""
    from primebrick_sdk.brick_enrollment import runtime_keypair_from_seed, generate_runtime_keypair
    seed = bytes(range(32))
    a = runtime_keypair_from_seed(seed)
    b = runtime_keypair_from_seed(seed)
    assert a["public_key_raw"] == b["public_key_raw"] and a["fingerprint"] == b["fingerprint"], "derivation not deterministic"
    fresh = generate_runtime_keypair()
    assert len(fresh["public_key_raw"]) == 32 and fresh["fingerprint"], "generated keypair malformed"


check("train versions consistent across the three libs", versions_are_the_release)
check("ed25519 sign/verify roundtrip + tamper rejection", ed25519_roundtrip)
check("export tombstone exact 5-key shape", tombstone_exact_shape)
check("config fetch tri-state: failure is None never {}", tri_state_failure_is_none)
check("apikey actor grammar machine:<uuid>", machine_actor_grammar)
check("org/team serialization reaches the wire headers", org_team_serialization)
check("canonical-json byte-exact object key sorting", canonical_json_byte_form)
check("runtime identity persists across boots in the state dir", runtime_identity_persists)
check("enrollment keypair derivation deterministic from seed", enrollment_keypair_deterministic)

print()
if failures:
    print(f"PROBE FAILED: {len(failures)} check(s) red — {', '.join(failures)}")
    sys.exit(1)
print("PROBE GREEN: the published train carries every contracted fix")
