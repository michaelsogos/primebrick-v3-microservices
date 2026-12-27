//! Dal gateway bootstrap — the ONLY module allowed to own the tokio-postgres
//! connection (mirror of py-boilerplate dal.py). The env contract (DATABASE_URL
//! only) is enforced at boot; the owned schema list is service identity
//! declared as CODE in OWNED_SCHEMAS — deliberately not env-configurable.
//!
//! Threading model: one connection, one runtime — the honest microservice
//! shape (tokio-postgres serializes/pipelines internally). Scale-out happens
//! by running more service instances, never by pooling inside the process.

use std::sync::OnceLock;

use tokio_postgres::{Client, NoTls};

/// The owned schema list — service identity as code. [0] is the schema the
/// migration engine materializes and the config table lives in.
pub const OWNED_SCHEMAS: [&str; 1] = ["rs_boilerplate"];

static CLIENT: OnceLock<Client> = OnceLock::new();

/// Open the connection — first boot side effect. The connection driver task
/// is spawned detached: tokio-postgres requires its connection object to be
/// driven for the wire protocol to make progress.
pub async fn init_dal() {
    let url = std::env::var("DATABASE_URL")
        .expect("DATABASE_URL missing — the only env-sourced setting");
    let (client, connection) = tokio_postgres::connect(&url, NoTls)
        .await
        .unwrap_or_else(|e| panic!("postgres connect: {e}"));
    tokio::spawn(async move {
        if let Err(e) = connection.await {
            eprintln!("[dal] postgres connection driver terminated: {e}");
        }
    });
    CLIENT.set(client).expect("init_dal must run exactly once");
    println!("[dal] connected");
}

/// The shared client — valid only after init_dal ran (boot ordering is
/// enforced by the orchestrator: init_dal is the first boot side effect,
/// before vault/migration/config reads).
pub fn client() -> &'static Client {
    CLIENT
        .get()
        .expect("dal not initialized — init_dal is the first boot side effect")
}

/// Symmetric close hook — tokio-postgres drops the wire with the client at
/// process exit; the hook exists so the boot contract shape stays mirrored.
pub async fn dal_close() {}
