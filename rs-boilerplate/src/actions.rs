//! test actions — the boilerplate's example RPC surface, byte-faithful port
//! of the TS reference `boilerplate/src/controllers/http/test-actions-route.ts`:
//!
//!   GET  /api/v1/actions/test-ping   — hello-world liveness probe
//!   POST /api/v1/actions/test-echo   — body-validated echo (write shape)
//!
//! Non-entity business endpoints live under /api/v1/actions/<action>
//! (api-path-conventions). Replace both routes with your domain actions on
//! clone — they exist to prove the cloned service serves for real the
//! moment the index.ts guard is removed.
//!
//! Both routes carry the `_authenticated_user` sentinel — any authenticated
//! identity passes, never a real grant: the permission-gated demonstrator
//! lives in config_entries.rs instead (mirror of the reference split).

use std::sync::Arc;

use primebrick_core::{Value, ext_json_parse};
use primebrick_sdk::openapi::RpcRouteOpenApi;
use primebrick_sdk::rpc_router::{RpcRoute, ValidatorThrow};

/// The two routes as ONE declaration — consumed by service_routes.rs inside
/// the rpc composition vec. Construction is infallible for the declared
/// surface: vocabulary validation passes by construction, exactly like the
/// reference module load.
pub fn test_action_routes() -> Vec<RpcRoute> {
    vec![ping_route(), echo_route()]
}

fn ping_route() -> RpcRoute {
    RpcRoute::new(
        "GET",
        "/api/v1/actions/test-ping",
        Arc::new(|_ctx| {
            Box::pin(async move {
                Ok(Value::object([
                    ("pong".to_string(), Value::Bool(true)),
                    ("service".to_string(), Value::string("boilerplate")),
                    (
                        "at".to_string(),
                        Value::string(primebrick_sdk::logger::iso_now_millis()),
                    ),
                ]))
            })
        }),
    )
    .expect("ping route vocabulary is closed-world valid")
    .permissions(vec!["_authenticated_user".to_string()])
    .openapi(RpcRouteOpenApi {
        summary: Some("Ping the service".to_string()),
        description: Some(
            "Hello-world probe — proves the service route surface is live after a clone. Replace on clone."
                .to_string(),
        ),
        tags: Some(vec!["test".to_string()]),
        request_schema: None,
        response_schema: Some(
            ext_json_parse(
                r#"{"type":"object","properties":{"pong":{"type":"boolean"},"service":{"type":"string"},"at":{"type":"string","format":"date-time"}}}"#,
            )
            .expect("ping response schema is literal-authored"),
        ),
        param_schema: None,
    })
}

fn echo_route() -> RpcRoute {
    RpcRoute::new(
        "POST",
        "/api/v1/actions/test-echo",
        Arc::new(|ctx| {
            Box::pin(async move {
                let message = ctx
                    .body
                    .as_object()
                    .and_then(|o| o.get("message"))
                    .cloned()
                    .unwrap_or(Value::Null);
                Ok(Value::object([("echo".to_string(), message)]))
            })
        }),
    )
    .expect("echo route vocabulary is closed-world valid")
    .permissions(vec!["_authenticated_user".to_string()])
    .body(Arc::new(|raw| {
        // Byte-port of the reference validator: message must be a non-empty
        // string; anything else is the plain-message validation throw the
        // taxonomy normalizes to 400 RFC7807.
        let valid = raw
            .as_object()
            .and_then(|o| o.get("message"))
            .and_then(|v| v.as_str())
            .is_some_and(|m| !m.is_empty());
        if valid {
            Ok(raw)
        } else {
            Err(ValidatorThrow::plain(
                "Request body must be { message: string }".to_string(),
            ))
        }
    }))
    .openapi(RpcRouteOpenApi {
        summary: Some("Echo a message back".to_string()),
        description: Some(
            "Example write RPC — validates the body envelope and echoes it. Replace on clone."
                .to_string(),
        ),
        tags: Some(vec!["test".to_string()]),
        request_schema: Some(
            ext_json_parse(
                r#"{"type":"object","required":["message"],"properties":{"message":{"type":"string"}}}"#,
            )
            .expect("echo request schema is literal-authored"),
        ),
        response_schema: None,
        param_schema: None,
    })
}
