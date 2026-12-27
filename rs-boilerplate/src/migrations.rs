//! Migration engine adapter — wraps the dal-rs migration engine in the
//! MigrationEnginePort shape create_microservice expects. The engine itself
//! is conformance-measured in fabric-spec; this adapter adds nothing but
//! the wiring seam (mirror of py-boilerplate db_migrations.py).

use std::path::PathBuf;

use primebrick_dal_pg::migrations::engine::{MigrationOptions, run_migrations};
use primebrick_sdk::create_microservice::{MigrationEnginePort, MigrationRunOutcome};

use crate::dal::client;

pub struct MigrationEngineAdapter {
    schema: &'static str,
    patches_dir: PathBuf,
    db_meta_dir: PathBuf,
}

impl MigrationEngineAdapter {
    pub fn new(schema: &'static str, db_meta_dir: PathBuf) -> Self {
        MigrationEngineAdapter {
            schema,
            patches_dir: db_meta_dir.join("patches"),
            db_meta_dir,
        }
    }

    async fn run(&self) -> Result<MigrationRunOutcome, String> {
        let opts = MigrationOptions {
            schema: self.schema,
            patches_dir: &self.patches_dir,
            db_meta_dir: Some(&self.db_meta_dir),
            allowed_trust: vec!["release", "dev"],
            approved_reviews: vec![],
            // the brick owns its schema end to end — first_boot true mirrors
            // the py/TS reference: the bifurcation guard is for shared
            // platform schemas, never for owned-schema services.
            first_boot: true,
            actor: Some("rs-boilerplate"),
            lock_wait_ms: 10000,
        };
        let result = run_migrations(client(), &opts).await?;
        for applied in &result.applied {
            println!("[db-migration] applied: {applied}");
        }
        Ok(MigrationRunOutcome {
            degraded: !result.failed.is_empty(),
            first_error: result.failed.first().map(|(_, e)| e.clone()),
        })
    }
}

impl MigrationEnginePort for MigrationEngineAdapter {
    async fn run_migrations(&self) -> Result<MigrationRunOutcome, String> {
        self.run().await
    }

    async fn retry_failed_patches(&self, _schema: &str, _actor: &str) -> Result<i64, String> {
        // remediation = re-run (mirror of the python adapter): the engine is
        // resumable by construction — already-applied patches skip atomically.
        let outcome = self.run().await?;
        Ok(if outcome.degraded { 0 } else { 1 })
    }
}
