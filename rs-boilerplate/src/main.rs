//! rs-boilerplate microservice — boot entry (clone-source AND permanent
//! dev-stack citizen: what you clone IS what runs — fusion doctrine,
//! python precedent user-ratified 2026-12-18).
//!
//! Mirror of the py-boilerplate `__main__.py` create_microservice wiring.
//! P1 scope: skeleton citizenship — boot, migrations, registration,
//! heartbeat, health, openapi, graceful shutdown. Entities arrive in P2.

mod actions;
mod adapters;
mod config_entries;
mod dal;
mod entities;
mod migrations;
mod nav_declaration;
mod service_routes;

use std::sync::Arc;

use primebrick_sdk::create_microservice::{
    BootRouteSurface, MicroserviceOptions, create_microservice,
};

use crate::dal::OWNED_SCHEMAS;

#[tokio::main]
async fn main() {
    println!("[rs-boilerplate] booting — rust lane pilot citizen");

    // auth config port — installed before the factory runs so boot step 4
    // (auth_load) resolves through it; the machinery lives in the sdk cache.
    primebrick_sdk::auth_gateway::init_auth_config(Arc::new(|| {
        Box::pin(adapters::load_auth_config_value())
    }));

    let db_meta_dir = std::env::current_dir().expect("cwd").join("db-meta");

    let result = create_microservice(MicroserviceOptions {
        service_name: "boilerplate".to_string(),
        service_display_name: "Rust Boilerplate Service".to_string(),
        service_description:
            "Clone-source template for new rust microservices — rename <rs-boilerplate> with your service code"
                .to_string(),
        icon: "package".to_string(),
        icon_type: "icon".to_string(),
        schemas: OWNED_SCHEMAS.iter().map(|s| s.to_string()).collect(),
        part_of: "system".to_string(),
        service_version: env!("CARGO_PKG_VERSION").to_string(),
        // init_dal is a sync hook in the factory contract; tokio-postgres
        // connect is async — block_in_place is the sanctioned tokio seam
        // for exactly this shape (multi-thread runtime guaranteed by
        // #[tokio::main] default flavor).
        init_dal: Box::new(|| {
            tokio::task::block_in_place(|| {
                tokio::runtime::Handle::current().block_on(dal::init_dal())
            })
        }),
        dal_close: Arc::new(|| Box::pin(dal::dal_close())),
        vault_pool: adapters::BrickVaultPool,
        config_repo: adapters::ConfigRepositoryAdapter,
        auth_load: Arc::new(|| {
            Box::pin(async {
                primebrick_sdk::auth_gateway::load_auth_config()
                    .await
                    .map(|_| ())
            })
        }),
        health_ping: Arc::new(|| Box::pin(adapters::health_ping())),
        route_surface: BootRouteSurface {
            handler: service_routes::build_route_handler(),
            entity_names: service_routes::entity_names(),
            factory_branded: true,
            nav_decls: nav_declaration::nav_decls(),
        },
        endpoints: vec![],
        nav: nav_declaration::boilerplate_nav(),
        internal_provenance: "enforce".to_string(),
        migration_engine: Some(migrations::MigrationEngineAdapter::new(
            OWNED_SCHEMAS[0],
            db_meta_dir,
        )),
        on_ready: None,
    })
    .await;

    match result {
        Ok(_ctx) => {
            println!("[rs-boilerplate] ready — serving until terminated");
            // stay alive — the service serves until the dev-stack (or the
            // operator) terminates it; graceful shutdown is wired inside
            // create_microservice.
            std::future::pending::<()>().await;
        }
        Err(e) => {
            eprintln!("[rs-boilerplate] boot failed: {e}");
            std::process::exit(1);
        }
    }
}
