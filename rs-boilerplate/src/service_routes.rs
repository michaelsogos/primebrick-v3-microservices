//! Service routes declaration — ONE declaration produces BOTH the request
//! routers and the OpenAPI spec served at /api/v1/openapi.json (anti-drift
//! by construction). P2 scope: the test_item entity CRUD surface with
//! per-action permission sentinels; rpc arrives in P3.
//!
//! COMPOSITION SEAM — lazy first use, mirror of the python doctrine
//! ("the connection resolves on FIRST USE, never at factory time"):
//! make_service_routes consumes the entity service, which borrows the dal
//! client, which exists only after the boot factory runs init_dal. The
//! declaration is therefore built inside the handler closure on the FIRST
//! request — never a race: the server accepts connections only after the
//! factory completes, so first use is always post-boot.

use std::sync::{Arc, OnceLock};

use primebrick_sdk::http_server::RouteHandler;
use primebrick_sdk::service_routes::{
    EntityRouteDecl, EntitySpecDecl, ServiceRoutesInput, make_service_routes,
};

use crate::entities::test_item_router_service;

/// permission sentinels — the closed-grammar vocabulary (mirror of the
/// reference `_authenticated_user` / `_authenticated_admin`): read surface
/// open to any authenticated user, writes admin-only. pub(crate): the nav
/// decl projection carries the SAME sentinels — one vocabulary, one home.
pub(crate) const READ_PERMS: [&str; 1] = ["_authenticated_user"];
pub(crate) const WRITE_PERMS: [&str; 1] = ["_authenticated_admin"];

fn perms(list: &[&str]) -> Option<Vec<String>> {
    Some(list.iter().map(|s| s.to_string()).collect())
}

fn build_inner() -> RouteHandler {
    let entity = EntityRouteDecl {
        entity_name: "test_item".to_string(),
        service: test_item_router_service(),
        // absent action = never registered (fail-closed by construction);
        // only the pilot surface is enabled: meta/list/get read-open,
        // create/update/delete admin-gated.
        permissions: vec![
            ("meta".to_string(), perms(&READ_PERMS)),
            ("list".to_string(), perms(&READ_PERMS)),
            ("get".to_string(), perms(&READ_PERMS)),
            ("audit".to_string(), perms(&READ_PERMS)),
            ("create".to_string(), perms(&WRITE_PERMS)),
            ("update".to_string(), perms(&WRITE_PERMS)),
            ("delete".to_string(), perms(&WRITE_PERMS)),
        ],
        duplicate_disabled: true,
        meta: Some(crate::entities::test_item_meta()),
        spec: Some(EntitySpecDecl {
            tag: Some("test_items".to_string()),
            label: Some("test item".to_string()),
            list_response: None,
        }),
    };
    make_service_routes(ServiceRoutesInput {
        title: "boilerplate".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        description: Some(
            "Clone-source template for new rust microservices — rename <rs-boilerplate> with your service code"
                .to_string(),
        ),
        schemas: vec!["boilerplate".to_string()],
        server_url: None,
        tags: vec![],
        entities: vec![entity],
        rpc: vec![
            crate::actions::test_action_routes(),
            crate::config_entries::config_entry_routes(),
        ],
    })
    .expect("service routes construction is infallible for the declared surface")
    .handler
}

pub fn build_route_handler() -> RouteHandler {
    let inner: Arc<OnceLock<RouteHandler>> = Arc::new(OnceLock::new());
    Arc::new(move |req, res| {
        let inner = Arc::clone(&inner);
        Box::pin(async move {
            let handler = inner.get_or_init(build_inner);
            handler(req, res).await
        })
    })
}

/// The entity inventory for boot-time auto-declaration — the registration
/// carries `endpoints.entities` and the events channels derived from these
/// names. ONE list, same source as the route surface.
pub fn entity_names() -> Vec<String> {
    vec!["test_item".to_string()]
}
