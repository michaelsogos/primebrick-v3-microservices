//! Service routes declaration — ONE declaration produces BOTH the request
//! routers and the OpenAPI spec (anti-drift by construction). P1 scope:
//! no domain entities, no rpc — the surface is the platform server plus
//! the derived empty-but-valid OpenAPI document. Entities arrive in P2.

use primebrick_sdk::service_routes::{ServiceRoutesHandler, ServiceRoutesInput, make_service_routes};

pub fn build_route_handler() -> ServiceRoutesHandler {
    make_service_routes(ServiceRoutesInput {
        title: "rs_boilerplate".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        description: Some(
            "Clone-source template for new rust microservices — rename <rs-boilerplate> with your service code"
                .to_string(),
        ),
        schemas: vec!["rs_boilerplate".to_string()],
        server_url: None,
        tags: vec![],
        entities: vec![],
        rpc: vec![],
    })
    .expect("service routes construction must be infallible for the empty P1 surface")
}
