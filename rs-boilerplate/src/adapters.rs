//! Service-side adapters — port of the TS/py boilerplate adapters. They
//! adapt the dal gateway to the SDK ports: config rows from
//! <schema>.config_entries at boot (never env), health probe, vault reads,
//! auth config (GATEWAY-resolved mode: the BE resolves the user, headers
//! forward it).

use primebrick_sdk::config_loader::{ConfigRepositoryPort, ConfigRow};
use primebrick_sdk::secret_vault::{SqlVaultPoolPort, VaultGenerationRow};

use crate::dal::client;

/// Reads config rows from the brick schema config_entries at boot —
/// the schema is the OWNED_SCHEMAS declaration, never a restated literal
/// (measured 2026-12-28: the hardcoded pre-rename schema survived the
/// brick rename and served the orphan rows — wrong port, wrong urls).
pub struct ConfigRepositoryAdapter;

impl ConfigRepositoryPort for ConfigRepositoryAdapter {
    async fn find_all(&self) -> Result<Vec<ConfigRow>, String> {
        let rows = client()
            .query(
                &format!("SELECT \"key\", \"value\" FROM \"{}\".\"config_entries\"", crate::dal::OWNED_SCHEMAS[0]),
                &[],
            )
            .await
            .map_err(|e| e.to_string())?;
        Ok(rows
            .iter()
            .map(|r| ConfigRow {
                key: r.get::<_, String>(0),
                value: r.get::<_, Option<String>>(1),
            })
            .collect())
    }
}

/// Vault generations read port — byte-mirror of the conformance fixture SQL
/// (the query text is fixed by the reader contract; the port owns binding).
pub struct BrickVaultPool;

impl SqlVaultPoolPort for BrickVaultPool {
    async fn query_generations(
        &self,
        qualified_table: &str,
        scope: &str,
        name: &str,
    ) -> Result<Vec<VaultGenerationRow>, String> {
        let rows = client()
            .query(
                &format!(
                    "SELECT generation, material FROM {qualified_table} WHERE scope = $1 AND name = $2 ORDER BY generation DESC"
                ),
                &[&scope, &name],
            )
            .await
            .map_err(|e| e.to_string())?;
        Ok(rows
            .iter()
            .map(|r| VaultGenerationRow {
                generation: r.get::<_, i64>(0),
                material: r.get::<_, String>(1),
            })
            .collect())
    }
}

/// DB health probe — true when a trivial roundtrip succeeds.
pub async fn health_ping() -> bool {
    client().query("SELECT 1 AS one", &[]).await.is_ok()
}

/// GATEWAY-RESOLVED auth config — mirrors the py/TS reference verbatim: the
/// BE already resolved the user and forwards the full AuthUser in headers.
pub async fn load_auth_config_value() -> primebrick_core::Value {
    use primebrick_core::Value;
    let rows = client()
        .query(
            &format!("SELECT \"key\", \"value\" FROM \"{}\".\"config_entries\"", crate::dal::OWNED_SCHEMAS[0]),
            &[],
        )
        .await
        .unwrap_or_default();
    let get = |key: &str| -> Option<String> {
        rows.iter()
            .find(|r| r.get::<_, String>(0) == key)
            .and_then(|r| r.get::<_, Option<String>>(1))
    };
    let opt = |k: &str| get(k).map(Value::string).unwrap_or(Value::Null);
    let mode = get("auth_mode")
        .unwrap_or_else(|| "GATEWAY".to_string())
        .to_uppercase();
    Value::object([
        ("mode".to_string(), Value::string(mode)),
        (
            "roles_path".to_string(),
            Value::string(get("auth_roles_path").unwrap_or_else(|| "roles".to_string())),
        ),
        ("oidc".to_string(), Value::object([])),
        (
            "gateway".to_string(),
            Value::object([
                ("secret".to_string(), opt("service_client_shield_secret")),
                (
                    "secret_header_name".to_string(),
                    opt("service_client_shield_secret_header"),
                ),
                ("public_secret".to_string(), opt("gateway_public_secret")),
                (
                    "public_secret_header_name".to_string(),
                    opt("gateway_public_secret_header"),
                ),
                (
                    "headers".to_string(),
                    Value::object([
                        ("user_id".to_string(), Value::string("x-user-id")),
                        ("email".to_string(), Value::string("x-user-email")),
                        ("name".to_string(), Value::string("x-user-name")),
                        ("roles".to_string(), Value::string("x-user-roles")),
                        ("idp_code".to_string(), Value::string("x-user-idp-code")),
                        ("idp_org".to_string(), Value::string("x-user-idp-org")),
                        (
                            "idp_username".to_string(),
                            Value::string("x-user-idp-username"),
                        ),
                        (
                            "permissions".to_string(),
                            Value::string("x-user-permissions"),
                        ),
                        ("is_admin".to_string(), Value::string("x-user-is-admin")),
                        ("is_system".to_string(), Value::string("x-user-is-system")),
                    ]),
                ),
            ]),
        ),
        (
            "enable_email_verification_check".to_string(),
            Value::Bool(false),
        ),
        ("enable_webauthn".to_string(), Value::Bool(false)),
        ("passkey_required".to_string(), Value::Bool(false)),
        ("enable_mfa".to_string(), Value::Bool(false)),
    ])
}
