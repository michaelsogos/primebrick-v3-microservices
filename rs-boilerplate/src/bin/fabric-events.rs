//! fabric-events — governed ENTITY_EVENTS stream probe for spec harnesses.
//!
//! The measurement vehicle for the entity-events end-user surface: connects
//! to the fleet NATS, opens an ephemeral pull consumer on the ENTITY_EVENTS
//! stream filtered by service code, unseals every captured envelope with the
//! same vault-derived key material the brick itself uses, and prints the
//! events as ext-json — one per line, after a first line declaring the
//! stream truth (`STREAM EXISTS` / `STREAM MISSING`) so a zero-capture is
//! never vacuous: the spec reads positive infrastructure evidence before
//! any absence claim.
//!
//! Usage: fabric-events <nats-url> <service-code> [uuid-filter]
//! Harness tooling, never sdk machinery — sibling of fabric-http.

use std::sync::Arc;

use futures_util::StreamExt;
use primebrick_core::{MessageEnvelope, Value, ext_json_parse, ext_json_stringify, open_envelope};
use primebrick_sdk::message_key_provider::{MessageKeyMaterial, MessageKeyProvider};
use primebrick_sdk::nats_events::{ENTITY_EVENTS_STREAM, MESSAGE_KEY_PART_A};
use primebrick_sdk::secret_vault::{
    SecretVaultReader, SqlVaultPoolPort, VaultGenerationRow, message_key_material_ref,
};

/// Vault generations read port over the probe's own one-shot connection —
/// the same fixed query text the brick adapter owns (fabric-http shape).
struct ProbeVaultPool {
    client: tokio_postgres::Client,
}

impl SqlVaultPoolPort for ProbeVaultPool {
    async fn query_generations(
        &self,
        qualified_table: &str,
        scope: &str,
        name: &str,
    ) -> Result<Vec<VaultGenerationRow>, String> {
        let rows = self
            .client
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

#[tokio::main]
async fn main() {
    let mut args = std::env::args().skip(1);
    let nats_url = args.next().unwrap_or_else(|| "nats://nats:4222".to_string());
    let service_code = match args.next() {
        Some(code) => code,
        None => {
            eprintln!("usage: fabric-events <nats-url> <service-code> [uuid-filter]");
            std::process::exit(2);
        }
    };
    let uuid_filter = args.next();

    // vault-backed key provider — the same boot anatomy the brick runs:
    // the probe unseals with production truth, never fixture material.
    let db_url = std::env::var("DATABASE_URL").unwrap_or_default();
    let (client, connection) = match tokio_postgres::connect(&db_url, tokio_postgres::NoTls).await {
        Ok(pair) => pair,
        Err(e) => {
            eprintln!("fabric-events failed: pg connect: {e}");
            std::process::exit(1);
        }
    };
    tokio::spawn(async move {
        let _ = connection.await;
    });
    let pool = ProbeVaultPool { client };
    let vault_reader = Arc::new(match SecretVaultReader::new(pool, "system") {
        Ok(reader) => reader,
        Err(e) => {
            eprintln!("fabric-events failed: vault reader: {e}");
            std::process::exit(1);
        }
    });
    let reader_for_closure = Arc::clone(&vault_reader);
    let key_reader = Box::new(
        move || -> std::pin::Pin<Box<dyn std::future::Future<Output = Option<MessageKeyMaterial>> + Send>> {
            let reader = Arc::clone(&reader_for_closure);
            Box::pin(async move {
                let reference = message_key_material_ref();
                match reader.read_generations(&reference).await {
                    Ok(Some(gens)) => Some(MessageKeyMaterial {
                        generation: gens.generation,
                        generations: gens.generations,
                    }),
                    _ => None,
                }
            })
        },
    );
    let provider = MessageKeyProvider::new(key_reader, MESSAGE_KEY_PART_A, std::time::Duration::from_millis(500));
    provider.refresh().await;

    let nc = match async_nats::connect(&nats_url).await {
        Ok(nc) => nc,
        Err(e) => {
            eprintln!("fabric-events failed: nats connect {nats_url}: {e}");
            std::process::exit(1);
        }
    };
    let js = async_nats::jetstream::new(nc);

    let stream = match js.get_stream(ENTITY_EVENTS_STREAM).await {
        Ok(stream) => stream,
        Err(_) => {
            println!("STREAM MISSING");
            std::process::exit(0);
        }
    };
    println!("STREAM EXISTS");

    let filter_subject = format!("events.{service_code}.>");
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or(0);
    let consumer_name = format!("probe-{:x}{:x}", nanos & 0xffffff, std::process::id() & 0xff);
    let consumer: async_nats::jetstream::consumer::PullConsumer = match stream
        .create_consumer(async_nats::jetstream::consumer::pull::Config {
            durable_name: Some(consumer_name),
            filter_subject: filter_subject.clone(),
            ack_policy: async_nats::jetstream::consumer::AckPolicy::None,
            ..Default::default()
        })
        .await
    {
        Ok(consumer) => consumer,
        Err(e) => {
            eprintln!("fabric-events failed: consumer create: {e}");
            std::process::exit(1);
        }
    };

    loop {
        let batch_result = consumer
            .fetch()
            .max_messages(50)
            .expires(std::time::Duration::from_millis(1200))
            .messages()
            .await;
        let mut batch = match batch_result {
            Ok(batch) => batch,
            Err(_) => break,
        };
        let mut count = 0usize;
        while let Some(msg) = batch.next().await {
            let msg = match msg {
                Ok(msg) => msg,
                Err(_) => continue,
            };
            count += 1;
            let Ok(data_str) = String::from_utf8(msg.payload.to_vec()) else {
                continue;
            };
            let Ok(parsed) = ext_json_parse(&data_str) else {
                continue;
            };
            let Some(tree) = parsed.as_object() else {
                continue;
            };
            let numeric = |v: Option<&Value>| -> Option<i64> {
                match v {
                    Some(Value::BigInt(i)) => i.to_string().parse().ok(),
                    Some(Value::Number(n)) => Some(*n as i64),
                    _ => None,
                }
            };
            let (Some(enc), Some(gen_num)) = (numeric(tree.get("enc")), numeric(tree.get("gen"))) else {
                continue;
            };
            let envelope = MessageEnvelope {
                enc,
                r#gen: gen_num,
                iv: tree.get("iv").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                data: tree.get("data").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            };
            let Ok(opened) = open_envelope(&envelope, |g| provider.key_for_generation(g).map(|k| k.to_vec())) else {
                continue;
            };
            if let Some(filter) = &uuid_filter {
                let matches = opened
                    .payload
                    .as_object()
                    .and_then(|o| o.get("event"))
                    .and_then(|e| e.as_object())
                    .and_then(|e| e.get("uuid"))
                    .and_then(Value::as_str)
                    == Some(filter.as_str());
                if !matches {
                    continue;
                }
            }
            // RS-P4: the consumer-visible output carries the sealing generation
            // alongside the payload — rotation-survival measurements assert which
            // generation sealed each frame, never just that the frame opened.
            let line = match opened.payload {
                Value::Object(entries) => {
                    let mut merged = entries;
                    merged.insert("gen".to_string(), Value::bigint(gen_num));
                    ext_json_stringify(&Value::Object(merged), None)
                }
                other => ext_json_stringify(&other, None),
            };
            println!("{}", line);
        }
        if count == 0 {
            break;
        }
    }
}
