//! Entity declarations — the `#[entity]` macro-authored inventory, never
//! hand-written metadata. Mirror of the TS boilerplate domain/entities and
//! the py-boilerplate entities.py: test_item is the example entity (replace
//! with your domain entities on clone, and delete it).
//!
//! ONE declaration feeds every plane — the single-declaration convergence:
//! the macro-emitted static EntityMeta drives the read plane (list
//! composition), the write plane (executor meta), the schema patches and
//! the served meta merge. The brick never restates the inventory in a
//! second vocabulary — exactly like the reference decorator chain.
//!
//! Physical shape note: uuid-keyed, no surrogate id column — the divergence
//! the python mirror ratified (the TS EntityBase surrogate is not mirrored).

use primebrick_core::{Value, ext_json_parse};
use primebrick_dal_pg::entity;
use primebrick_dal_pg::entity_service::{EntityService, make_entity_service};
use primebrick_dal_pg::meta::PrimebrickEntity;
use primebrick_dal_pg::meta_merge::with_column_constraints;

use crate::dal::client;

/// test_item — the boilerplate's example entity. Canonical shape:
/// `auditable` + `deletable` capability flags inject the audit/deletable
/// column families parent-first (the mixin order of the reference chain);
/// the struct carries only the key and the domain columns.
#[allow(dead_code)]
#[entity(table = "test_items", schema = "boilerplate", auditable, deletable, audit_trail)]
pub struct TestItemEntity {
    #[key]
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[unique]
    #[column(length = 120, nullable = false)]
    pub name: String,
    #[column(nullable = true)]
    pub note: Option<String>,
    #[column(nullable = false, default_sql = "true")]
    pub enabled: bool,
}

/// The authored meta fragment — UX facts only (labels/orders/types). The
/// wire meta is the MERGE with the class facts (audit columns, constraints)
/// derived by `with_column_constraints` — never hand-written here. Default
/// sort comes from the fragment, never hardcoded in the FE.
/// Authored as ext-json and parsed at composition — the same construction
/// the conformance testees use: the object literal vocabulary of rust
/// Values is the wrong tool for a 20-key fragment.
const TEST_ITEM_META_FRAGMENT_JSON: &str = r#"{
  "entity": "test_item",
  "translation_key": "test_item",
  "entities_ns": "boilerplate",
  "uid": "uuid",
  "display_field": "name",
  "columns": [
    {"key": "name", "label_key": "boilerplate.entities.test_item.fields.name", "type": "text", "order": 10},
    {"key": "note", "label_key": "boilerplate.entities.test_item.fields.note", "type": "text", "order": 20},
    {"key": "enabled", "label_key": "boilerplate.entities.test_item.fields.enabled", "type": "boolean", "order": 30}
  ],
  "default_sort": [{"key": "updated_at", "dir": "desc"}]
}"#;

/// The merged wire meta — one resolved object feeding TWO consumers exactly
/// like the reference: the entity service composition (search/sort scope
/// derivation) and the route declaration (the served surface).
pub fn test_item_meta() -> Value {
    let fragment = ext_json_parse(TEST_ITEM_META_FRAGMENT_JSON).expect(
        "test_item meta fragment is literal-authored — a parse failure is a compile-time class bug",
    );
    with_column_constraints(&fragment, &TestItemEntity::META)
        .expect("test_item meta merge is infallible for a well-formed fragment")
}

/// Actor resolution (RS-W59 — the pilot-scope constant is retired): the
/// supplier mirrors the reference wiring exactly (US passes the sdk
/// requireActor — entity-service.ts:209). The service is constructed once
/// and shared across requests by design: the closure captures nothing and
/// resolves the task-local session of the REQUESTING task at write time,
/// so every write stamps the human who made it. Writes outside any session
/// scope panic loud — the reference throw semantics, a construction bug
/// never a runtime condition; non-HTTP paths wrap in run_as_system.

/// Construct the entity service against the live dal client. Construction
/// is I/O-free by doctrine — but it borrows the client, so it must happen
/// after init_dal ran. The composition seam is the lazy route handler in
/// service_routes.rs: the first request is post-boot by construction (the
/// server never accepts before the factory completes), so resolution at
/// first use is never a race — mirror of the python "connection resolves
/// on FIRST USE, never at factory time".
pub fn make_test_items_service() -> EntityService<'static> {
    make_entity_service(
        client(),
        &TestItemEntity::META,
        test_item_meta(),
        primebrick_sdk::session_context::require_actor,
        None,
    )
    .expect("test_items service construction is infallible with the merged meta")
    // the composition-time read seam — mirror of the python boilerplate
    // services (test_items.py:44-57): the boot-wired process-global emission
    // port, None before wiring = eventless writes by construction.
    .with_event_port(primebrick_sdk::nats_events::get_entity_event_port())
}

// ─── router-facing adaptation ───────────────────────────────────────────────
//
// The sdk router consumes the duck-typed mirror shape — one optional closure
// per operation, never the dal object directly (entity-crud-core conformance
// measures the router against echo fixtures of exactly this shape). The
// adaptation is pure delegation: the dal service owns every semantic, the
// closures only translate the error vocabulary into the router taxonomy.

use std::sync::Arc as StdArc;

use primebrick_dal_pg::entity_service::ServiceError;
use primebrick_sdk::entity_router::EntityService as RouterEntityService;
use primebrick_sdk::http_server::PipelineError;
use primebrick_sdk::rpc_router::{RouterError, ValidationError};

/// The dal detail payload rides the pipeline as Value::Str — the raw jsonb
/// string exactly as it arrived on the PG wire. The crash boundary hands it
/// to map_dal_error, which parses it once; nothing in transit inspects it.
fn detail_wire(detail: &Option<String>) -> Option<Value> {
    detail.clone().map(Value::Str)
}

fn to_router_error(err: ServiceError) -> RouterError {
    match err.js_name {
        "ValidationError" => RouterError::Validation(ValidationError {
            message: err.message,
            internal_code: err.code.to_string(),
            extra: None,
        }),
        "NotFoundError" => RouterError::Other(PipelineError {
            type_name: "NotFoundError".to_string(),
            message: err.message,
            internal_code: Some(err.code.to_string()),
            status: Some(404),
            detail: detail_wire(&err.detail),
        }),
        _ => RouterError::Other(PipelineError {
            type_name: err.js_name.to_string(),
            message: err.message,
            internal_code: Some(err.code.to_string()),
            status: None,
            detail: detail_wire(&err.detail),
        }),
    }
}

/// The router-facing service for test_item — composition of the dal service
/// into the closure vocabulary. Capability facts mirror the declaration:
/// auditable by the mixin, never clonable (the pilot enables no duplicate).
pub fn test_item_router_service() -> RouterEntityService {
    let svc = StdArc::new(make_test_items_service());
    let list_svc = StdArc::clone(&svc);
    let get_svc = StdArc::clone(&svc);
    let create_svc = StdArc::clone(&svc);
    let update_svc = StdArc::clone(&svc);
    let delete_svc = StdArc::clone(&svc);
    let check_exists_svc = StdArc::clone(&svc);
    let audit_svc = StdArc::clone(&svc);
    RouterEntityService {
        list: Some(StdArc::new(move |q: Value| {
            let svc = StdArc::clone(&list_svc);
            Box::pin(async move { svc.list(&q).await.map_err(to_router_error) })
                as std::pin::Pin<
                    Box<dyn std::future::Future<Output = Result<Value, RouterError>> + Send>,
                >
        })),
        get: Some(StdArc::new(move |uuid: String| {
            let svc = StdArc::clone(&get_svc);
            Box::pin(async move { svc.get(&uuid).await.map_err(to_router_error) })
                as std::pin::Pin<
                    Box<dyn std::future::Future<Output = Result<Value, RouterError>> + Send>,
                >
        })),
        create: Some(StdArc::new(move |entity: Value| {
            let svc = StdArc::clone(&create_svc);
            Box::pin(async move { svc.create(&entity).await.map_err(to_router_error) })
                as std::pin::Pin<
                    Box<dyn std::future::Future<Output = Result<Value, RouterError>> + Send>,
                >
        })),
        update: Some(StdArc::new(move |(uuid, entity): (String, Value)| {
            let svc = StdArc::clone(&update_svc);
            Box::pin(async move { svc.update(&uuid, &entity).await.map_err(to_router_error) })
                as std::pin::Pin<
                    Box<dyn std::future::Future<Output = Result<Value, RouterError>> + Send>,
                >
        })),
        delete: Some(StdArc::new(
            move |(uuid, version, _reasons): (String, i64, Option<Value>)| {
                let svc = StdArc::clone(&delete_svc);
                Box::pin(async move { svc.delete(&uuid, version).await.map_err(to_router_error) })
                    as std::pin::Pin<
                        Box<dyn std::future::Future<Output = Result<Value, RouterError>> + Send>,
                    >
            },
        )),
        check_exists: Some(StdArc::new(move |filters: Value| {
            let svc = StdArc::clone(&check_exists_svc);
            Box::pin(async move { svc.check_exists(&filters).await.map_err(to_router_error) })
                as std::pin::Pin<
                    Box<dyn std::future::Future<Output = Result<Value, RouterError>> + Send>,
                >
        })),
        audit: Some(StdArc::new(move |(uuid, page, limit): (String, i64, i64)| {
            let svc = StdArc::clone(&audit_svc);
            Box::pin(async move { svc.audit(&uuid, page, limit).await.map_err(to_router_error) })
                as std::pin::Pin<
                    Box<dyn std::future::Future<Output = Result<Value, RouterError>> + Send>,
                >
        })),
        clonable: false,
        auditable: true,
        ..Default::default()
    }
}
