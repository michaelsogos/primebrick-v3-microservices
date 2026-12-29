//! config_entry surface — byte-faithful port of the TS reference
//! `boilerplate/src/controllers/http/config-route.ts` backed by the service
//! semantics of `modules/config-entries/config-entries.service.ts`:
//!
//!   GET /api/v1/entities/config_entry/meta    → entity metadata
//!   GET /api/v1/entities/config_entry/list    → all rows in the wire projection
//!   GET /api/v1/entities/config_entry/:uuid   → single row (404 escape hatch)
//!   PUT /api/v1/entities/config_entry/:uuid   → optimistic-locked value update
//!
//! THE RBAC DEMONSTRATOR of the template: unlike the sentinel-gated test
//! actions, this surface carries REAL permissions — modules.config.read.single
//! on reads, modules.config.update.single on the write — so a clone proves
//! per-grant enforcement the moment it serves.
//!
//! Implementation honesty: the reference service is a DomainService whose
//! compiled semantics are projection query + keyed find + optimistic update;
//! the port runs exactly those statements through the dal client (the brick
//! owns its schema — no second abstraction layer for three statements).
//! Pilot-scope simplifications, ledgered: version-conflict wire shape is a
//! 400 validation error (the reference dal conflict taxonomy is P4+ scope);
//! actor stamping on updated_by resolves through require_actor exactly like
//! the entity write path.

use std::sync::Arc;

use primebrick_core::{OrderedObject, Value, ext_json_parse, ext_json_stringify};
use primebrick_sdk::openapi::RpcRouteOpenApi;
use primebrick_sdk::rpc_router::{RawResponse, RpcRoute, RouterError, ValidationError, ValidatorThrow};

use crate::dal::client;

/// Static-identity keys — deployed-artifact identity, never runtime-editable
/// (mirror of STATIC_SERVICE_CONFIG_KEYS in the reference config-loader).
const STATIC_SERVICE_CONFIG_KEYS: [&str; 2] = ["service_code", "service_base_url"];

/// The exact reference guard — throws the reference ValidationError message.
fn assert_writable_config_key(key: &str) -> Result<(), RouterError> {
    if STATIC_SERVICE_CONFIG_KEYS.contains(&key) {
        return Err(RouterError::Validation(ValidationError {
            message: format!(
                "Config key \"{key}\" is static service identity — it cannot be edited at runtime. Change the deployed artifact (package.json/service config) and redeploy."
            ),
            internal_code: "VALIDATION_ERROR".to_string(),
            extra: None,
        }));
    }
    Ok(())
}

/// The wire projection — reference configProjection, one list never restated.
const PROJECTION_SQL: &str =
    "uuid::text, key, value, label_key, description_key, version";

/// Row tuple → wire object. version is integer in pg — the wire carries it
/// as a bare number exactly like the reference ext-json bigint projection.
fn row_to_value(row: &(String, String, Option<String>, Option<String>, Option<String>, i32)) -> Value {
    let mut obj = OrderedObject::new();
    obj.insert("uuid", Value::string(row.0.clone()));
    obj.insert("key", Value::string(row.1.clone()));
    obj.insert(
        "value",
        match &row.2 {
            Some(v) => Value::string(v.clone()),
            None => Value::Null,
        },
    );
    obj.insert(
        "label_key",
        match &row.3 {
            Some(v) => Value::string(v.clone()),
            None => Value::Null,
        },
    );
    obj.insert(
        "description_key",
        match &row.4 {
            Some(v) => Value::string(v.clone()),
            None => Value::Null,
        },
    );
    obj.insert("version", Value::BigInt(primebrick_core::BigInt::from(row.5)));
    Value::Object(obj)
}

type ProjectionRow = (String, String, Option<String>, Option<String>, Option<String>, i32);

fn project(row: &tokio_postgres::Row) -> ProjectionRow {
    (
        row.get(0),
        row.get(1),
        row.get(2),
        row.get(3),
        row.get(4),
        row.get(5),
    )
}

/// All entries in the wire projection — unordered exactly like the reference
/// svc.query (no ORDER BY in the compiled semantics).
async fn list_entries() -> Result<Vec<Value>, String> {
    let sql = format!(
        "SELECT {PROJECTION_SQL} FROM boilerplate.config_entries WHERE deleted_at IS NULL"
    );
    let rows = client()
        .query(&sql, &[])
        .await
        .map_err(|e| format!("config_entries list: {e}"))?;
    Ok(rows.iter().map(|r| row_to_value(&project(r))).collect())
}

/// Single entry by uuid — None when unknown (never an error).
async fn get_entry(uuid: &str) -> Result<Option<Value>, String> {
    let sql = format!(
        "SELECT {PROJECTION_SQL} FROM boilerplate.config_entries WHERE uuid::text = $1 AND deleted_at IS NULL"
    );
    let rows = client()
        .query(&sql, &[&uuid])
        .await
        .map_err(|e| format!("config_entries get: {e}"))?;
    Ok(rows.first().map(|r| row_to_value(&project(r))))
}

/// Optimistic-locked value update — the reference updateValue semantics:
/// unknown uuid → Ok(None) (the route serves 200 + null, never a 404 — the
/// reference wire behavior); static key → the guard throw; version conflict
/// → pilot-scope validation error. Returns the re-read row.
async fn update_value(uuid: &str, value: &str, version: i64) -> Result<Option<Value>, RouterError> {
    let key_row = client()
        .query(
            "SELECT key FROM boilerplate.config_entries WHERE uuid::text = $1 AND deleted_at IS NULL",
            &[&uuid],
        )
        .await
        .map_err(|e| RouterError::Other(pipeline_error(&format!("config_entries key lookup: {e}"))))?;
    let Some(key_row) = key_row.first() else {
        return Ok(None);
    };
    let key: String = key_row.get(0);
    assert_writable_config_key(&key)?;

    let actor = primebrick_sdk::session_context::require_actor();
    let updated = client()
        .execute(
            "UPDATE boilerplate.config_entries SET value = $1, version = version + 1, updated_at = now(), updated_by = $4 WHERE uuid::text = $2 AND version = $3 AND deleted_at IS NULL",
            &[&value, &uuid, &(version as i32), &actor],
        )
        .await
        .map_err(|e| RouterError::Other(pipeline_error(&format!("config_entries update: {e}"))))?;
    if updated == 0 {
        return Err(RouterError::Validation(ValidationError {
            message: format!(
                "config_entry {uuid} version conflict — the row was written since the caller read it (optimistic concurrency)"
            ),
            internal_code: "VALIDATION_ERROR".to_string(),
            extra: None,
        }));
    }
    get_entry(uuid)
        .await
        .map_err(|e| RouterError::Other(pipeline_error(&e)))
}

/// The served entity meta — literal port of the reference CONFIG_ENTRIES_META
/// consumed by MCP get_entity_meta and the FE config pages.
const CONFIG_ENTRIES_META_JSON: &str = r#"{
  "entity": "config_entry",
  "module": "boilerplate",
  "fields": [
    {"name": "uuid", "type": "uuid", "nullable": false, "primary_key": true},
    {"name": "key", "type": "string", "nullable": false, "description": "Configuration key name"},
    {"name": "value", "type": "string", "nullable": false, "description": "Configuration value"},
    {"name": "label_key", "type": "string", "nullable": true, "description": "i18n key for display label"},
    {"name": "description_key", "type": "string", "nullable": true, "description": "i18n key for description"},
    {"name": "version", "type": "integer", "nullable": false, "description": "Optimistic lock version"},
    {"name": "created_at", "type": "timestamp", "nullable": false, "description": "Record creation timestamp"},
    {"name": "updated_at", "type": "timestamp", "nullable": true, "description": "Last update timestamp"}
  ],
  "actions": [
    {"op": "list", "permissions": ["modules.config.read.single"], "enabled": true},
    {"op": "get", "permissions": ["modules.config.read.single"], "enabled": true},
    {"op": "update.single", "permissions": ["modules.config.update.single"], "enabled": true}
  ]
}"#;

fn config_entries_meta() -> Value {
    ext_json_parse(CONFIG_ENTRIES_META_JSON)
        .expect("config_entries meta is literal-authored — a parse failure is a compile-time class bug")
}

/// The 404 escape hatch — mirror of the reference sendError direct write on
/// the unknown-uuid read path: RFC7807 with the custom internal code,
/// severity MEDIUM, through the raw response channel.
fn not_found_raw_response() -> RawResponse {
    let body = ext_json_parse(
        r#"{"type":"https://primebrick.io/errors/config-entry-not-found","title":"Config entry not found","status":404,"detail":"Config entry not found","internal_code":"config-entry-not-found","severity":"MEDIUM"}"#,
    )
    .expect("404 body is literal-authored");
    RawResponse {
        status: 404,
        headers: vec![("Content-Type".to_string(), "application/json".to_string())],
        body: ext_json_stringify(&body, None).into_bytes(),
    }
}

fn uuid_param(ctx: &primebrick_sdk::rpc_router::RpcContext) -> String {
    ctx.params
        .iter()
        .find(|(name, _)| name == "uuid")
        .and_then(|(_, v)| v.clone())
        .unwrap_or_default()
}

fn pipeline_error(msg: &str) -> primebrick_sdk::http_server::PipelineError {
    primebrick_sdk::http_server::PipelineError::generic(msg)
}

/// The four routes as ONE declaration — the reference configEntryRoutes.
pub fn config_entry_routes() -> Vec<RpcRoute> {
    vec![meta_route(), list_route(), get_route(), put_route()]
}

fn meta_route() -> RpcRoute {
    RpcRoute::new(
        "GET",
        "/api/v1/entities/config_entry/meta",
        Arc::new(|_ctx| Box::pin(async move { Ok(config_entries_meta()) })),
    )
    .expect("meta route vocabulary is closed-world valid")
    .permissions(vec!["modules.config.read.single".to_string()])
    .openapi(RpcRouteOpenApi {
        summary: Some("Config entry entity metadata".to_string()),
        description: None,
        tags: Some(vec!["config_entries".to_string()]),
        request_schema: None,
        response_schema: None,
        param_schema: None,
    })
}

fn list_route() -> RpcRoute {
    RpcRoute::new(
        "GET",
        "/api/v1/entities/config_entry/list",
        Arc::new(|_ctx| {
            Box::pin(async move {
                let rows = list_entries()
                    .await
                    .map_err(|e| RouterError::Other(pipeline_error(&e)))?;
                Ok(Value::object([(
                    "config_entries".to_string(),
                    Value::Array(rows),
                )]))
            })
        }),
    )
    .expect("list route vocabulary is closed-world valid")
    .permissions(vec!["modules.config.read.single".to_string()])
    .openapi(RpcRouteOpenApi {
        summary: Some("List config entries".to_string()),
        description: None,
        tags: Some(vec!["config_entries".to_string()]),
        request_schema: None,
        response_schema: Some(
            ext_json_parse(
                r#"{"type":"object","properties":{"config_entries":{"type":"array","items":{"type":"object","properties":{"uuid":{"type":"string","format":"uuid"},"key":{"type":"string"},"value":{"type":"string"},"label_key":{"type":"string"},"description_key":{"type":"string"}}}}}}"#,
            )
            .expect("list response schema is literal-authored"),
        ),
        param_schema: None,
    })
}

fn get_route() -> RpcRoute {
    RpcRoute::new(
        "GET",
        "/api/v1/entities/config_entry/:uuid",
        Arc::new(|ctx| {
            Box::pin(async move {
                let uuid = uuid_param(&ctx);
                let row = get_entry(&uuid)
                    .await
                    .map_err(|e| RouterError::Other(pipeline_error(&e)))?;
                match row {
                    Some(v) => Ok(v),
                    None => {
                        // The reference escape hatch — direct response write,
                        // the JSON envelope never applies.
                        *ctx.raw_response.lock().expect("raw response lock") =
                            Some(not_found_raw_response());
                        Ok(Value::Null)
                    }
                }
            })
        }),
    )
    .expect("get route vocabulary is closed-world valid")
    .permissions(vec!["modules.config.read.single".to_string()])
    .openapi(RpcRouteOpenApi {
        summary: Some("Get a config entry by UUID".to_string()),
        description: None,
        tags: Some(vec!["config_entries".to_string()]),
        request_schema: None,
        response_schema: None,
        param_schema: None,
    })
}

fn put_route() -> RpcRoute {
    RpcRoute::new(
        "PUT",
        "/api/v1/entities/config_entry/:uuid",
        Arc::new(|ctx| {
            Box::pin(async move {
                let uuid = uuid_param(&ctx);
                let entity = ctx.body;
                let value = entity
                    .as_object()
                    .and_then(|o| o.get("value"))
                    .and_then(|v| v.as_str().map(|s| s.to_string()))
                    .unwrap_or_default();
                let version = entity
                    .as_object()
                    .and_then(|o| o.get("version"))
                    .and_then(|v| match v {
                        Value::Number(n) => Some(*n as i64),
                        // BigInt IS the ext-json wire shape of integer
                        // numerics — the coercion lives here at the boundary,
                        // exactly like the security-lane lesson prescribes.
                        Value::BigInt(b) => i64::try_from(b).ok(),
                        Value::Str(s) => s.parse::<i64>().ok(),
                        _ => None,
                    })
                    .unwrap_or(0);
                let result = update_value(&uuid, &value, version).await?;
                Ok(Value::object([(
                    "config_entries".to_string(),
                    result.unwrap_or(Value::Null),
                )]))
            })
        }),
    )
    .expect("put route vocabulary is closed-world valid")
    .permissions(vec!["modules.config.update.single".to_string()])
    .body(Arc::new(|raw| {
        // `{entity}` write-payload standard (same envelope as the BE);
        // `translations` is rejected — translations writes are gateway-owned.
        // Byte-port of the reference validator messages.
        let obj = raw.as_object();
        let entity = obj.and_then(|o| o.get("entity"));
        let translations_present = obj.is_some_and(|o| o.get("translations").is_some());
        if translations_present
            || entity.is_none()
            || !entity.is_some_and(|e| e.as_object().is_some())
        {
            return Err(ValidatorThrow::plain(
                "Request body must be { entity: {...} }".to_string(),
            ));
        }
        let entity = entity.expect("checked above").as_object().expect("checked above");
        if entity.get("value").is_none() {
            return Err(ValidatorThrow::plain(
                "Missing 'value' in request body".to_string(),
            ));
        }
        if entity.get("version").is_none() {
            return Err(ValidatorThrow::plain(
                "Missing 'version' in entity (optimistic concurrency)".to_string(),
            ));
        }
        // The reference returns the unwrapped entity — the handler consumes
        // entity fields directly, never the envelope.
        Ok(Value::Object({
            let mut out = OrderedObject::new();
            for (k, v) in entity.iter() {
                out.insert(k, v.clone());
            }
            out
        }))
    }))
    .openapi(RpcRouteOpenApi {
        summary: Some("Update a config entry value by UUID".to_string()),
        description: None,
        tags: Some(vec!["config_entries".to_string()]),
        request_schema: Some(
            ext_json_parse(
                r#"{"type":"object","required":["entity"],"properties":{"entity":{"type":"object"}}}"#,
            )
            .expect("put request schema is literal-authored"),
        ),
        response_schema: None,
        param_schema: None,
    })
}
