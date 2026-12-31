"""Service-side adapters — port of the TS py_boilerplate adapters/.
They adapt the dal gateway to the SDK ports: config rows from
<schema>.config_entries at boot (never env), health probe, auth config
(GATEWAY-resolved mode: the BE resolves the user, headers forward it).
"""

from .dal import dal_pool


class ConfigRepositoryAdapter:
    """Reads config rows from py_boilerplate.config_entries at boot."""

    async def find_all(self):
        rows = await dal_pool().query(
            'SELECT "key", "value" FROM "py_boilerplate"."config_entries"'
        )
        return [{"key": r["key"], "value": r.get("value")} for r in rows]


class HealthCheckAdapter:
    async def ping(self):
        try:
            await dal_pool().query("SELECT 1 AS one")
            return True
        except Exception:
            return False


class BoilerplateAuthConfigPort:
    """GATEWAY-RESOLVED auth — mirrors the TS reference verbatim: the BE
    already resolved the user and forwards the full AuthUser in headers.

    NOTE: the python create_microservice contract calls auth_config_port()
    with no config_loader argument (SDK port gap vs the TS reference —
    ledgered in the polyglot plan). Until the SDK grows the injection,
    this port reads the config table itself through the dal gateway."""

    async def load(self):
        rows = await dal_pool().query(
            'SELECT "key", "value" FROM "py_boilerplate"."config_entries"'
        )
        cfg = {r["key"]: r.get("value") for r in rows}

        def get(key):
            return cfg.get(key)

        return {
            "mode": (get("auth_mode") or "GATEWAY").upper(),
            "roles_path": get("auth_roles_path") or "roles",
            "oidc": {},
            "gateway": {
                "secret": get("service_client_shield_secret"),
                "secret_header_name": get("service_client_shield_secret_header"),
                "public_secret": get("gateway_public_secret"),
                "public_secret_header_name": get("gateway_public_secret_header"),
                "headers": {
                    "user_id": "x-user-id",
                    "email": "x-user-email",
                    "name": "x-user-name",
                    "roles": "x-user-roles",
                    "idp_code": "x-user-idp-code",
                    "idp_org": "x-user-idp-org",
                    "org_uuid": "x-user-org-uuid",
                    "team_uuids": "x-user-team-uuids",
                    "idp_username": "x-user-idp-username",
                    "permissions": "x-user-permissions",
                    "is_admin": "x-user-is-admin",
                    "is_system": "x-user-is-system",
                },
            },
            "enable_email_verification_check": False,
            "enable_webauthn": False,
            "passkey_required": False,
            "enable_mfa": False,
        }
