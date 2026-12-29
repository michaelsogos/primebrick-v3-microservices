//! fabric-http — governed internal HTTP probe for spec harnesses.
//!
//! Byte-faithful port of the reference `herald/scripts/fabric-http.mjs`
//! (RS-W44): signs the request with the real internal proof-of-possession
//! machinery keyed by the same vault-derived material the brick itself
//! uses — the only legitimate class through the BE proxy's internal wall
//! (raw unsigned fetches get 401 AUTH_SIGNATURE_MISSING by design).
//!
//! Usage: fabric-http <url> [pin-instance-id]
//! Prints `<status>` on line 1 and the body on the rest — the spec parses.
//!
//! The transport is a minimal HTTP/1.1 client over tokio TCP: the probe
//! targets plaintext intra-fabric HTTP only, and the brick image carries
//! no curl/wget by design. Harness tooling, never sdk machinery.

use std::sync::Arc;

use primebrick_sdk::http_signing::{set_message_key_source, sign_internal_request};
use primebrick_sdk::message_key_provider::{MessageKeyMaterial, MessageKeyProvider};
use primebrick_sdk::nats_events::MESSAGE_KEY_PART_A;
use primebrick_sdk::secret_vault::{
    SecretVaultReader, SqlVaultPoolPort, VaultGenerationRow, message_key_material_ref,
};

/// Vault generations read port over the probe's own one-shot connection —
/// the same fixed query text the brick adapter owns.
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

/// Minimal HTTP/1.1 exchange: one GET, `Connection: close`, response read to
/// end-of-stream. Returns (status, body) with chunked transfer decoding —
/// the two framings a dev-fabric server can realistically answer with.
async fn http_get(
    host: &str,
    port: u16,
    method: &str,
    path: &str,
    headers: &[(String, String)],
    body: Option<&str>,
) -> Result<(u16, String), String> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut stream = tokio::net::TcpStream::connect((host, port))
        .await
        .map_err(|e| format!("connect {host}:{port}: {e}"))?;
    // the method parameter is the request line — never a hardcoded GET — and
    // the body is actually transmitted: signing covers method+body, so a
    // transport that drops either guarantees AUTH_SIGNATURE_INVALID on every
    // write probe (measured RS-W45: GETs passed, every POST 401).
    let mut req = format!("{method} {path} HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: close\r\n");
    for (k, v) in headers {
        req.push_str(&format!("{k}: {v}\r\n"));
    }
    if let Some(body) = body {
        req.push_str(&format!(
            "content-type: application/json\r\ncontent-length: {}\r\n",
            body.len()
        ));
    }
    req.push_str("\r\n");
    if let Some(body) = body {
        req.push_str(body);
    }
    stream
        .write_all(req.as_bytes())
        .await
        .map_err(|e| format!("write: {e}"))?;
    let mut raw = Vec::new();
    stream
        .read_to_end(&mut raw)
        .await
        .map_err(|e| format!("read: {e}"))?;
    let text = String::from_utf8_lossy(&raw).into_owned();
    let (head, body) = text
        .split_once("\r\n\r\n")
        .ok_or_else(|| format!("malformed response: {}", &text[..text.len().min(120)]))?;
    let status: u16 = head
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .ok_or_else(|| {
            format!(
                "malformed status line: {}",
                head.lines().next().unwrap_or("")
            )
        })?;
    let chunked = head
        .to_ascii_lowercase()
        .contains("transfer-encoding: chunked");
    let body = if chunked {
        decode_chunked(body)
    } else {
        body.to_string()
    };
    Ok((status, body))
}

/// Chunked transfer decoding — hex-size frames terminated by the zero chunk.
/// Trailers are not emitted by any dev-fabric server; framing errors surface
/// as truncated content, which the spec's exact-match assertions catch.
fn decode_chunked(input: &str) -> String {
    let mut out = String::new();
    let mut rest = input;
    loop {
        let Some((size_line, tail)) = rest.split_once("\r\n") else {
            break;
        };
        let Ok(size) = usize::from_str_radix(size_line.trim(), 16) else {
            break;
        };
        if size == 0 {
            break;
        }
        if tail.len() < size + 2 {
            out.push_str(tail);
            break;
        }
        out.push_str(&tail[..size]);
        rest = &tail[size + 2..];
    }
    out
}

#[tokio::main]
async fn main() {
    let mut args = std::env::args().skip(1);
    let (Some(url), pin) = (args.next(), args.next()) else {
        eprintln!("usage: fabric-http <url> [pin-instance-id] [headers-json] [method] [body]");
        std::process::exit(2);
    };
    let pin = pin.filter(|p| !p.is_empty());
    let extra_headers_json = args.next().filter(|h| !h.is_empty());
    let method = args
        .next()
        .filter(|m| !m.is_empty())
        .unwrap_or_else(|| "GET".to_string());
    let body = args.next().filter(|b| !b.is_empty());

    // url decomposition — plaintext host:port/path only, by probe doctrine.
    let stripped = url.strip_prefix("http://").unwrap_or(&url);
    let (authority, path) = stripped.split_once('/').unwrap_or((stripped, ""));
    let path = format!("/{path}");
    let (host, port) = match authority.split_once(':') {
        Some((h, p)) => (h.to_string(), p.parse::<u16>().unwrap_or(80)),
        None => (authority.to_string(), 80),
    };

    // vault-backed key window — the identical boot composition the brick
    // runs in create_microservice, one-shot for the probe lifetime.
    let db_url = std::env::var("DATABASE_URL").unwrap_or_default();
    let (client, connection) = match tokio_postgres::connect(&db_url, tokio_postgres::NoTls).await {
        Ok(pair) => pair,
        Err(e) => {
            eprintln!("fabric-http failed: pg connect: {e}");
            std::process::exit(1);
        }
    };
    tokio::spawn(async move {
        let _ = connection.await;
    });
    let pool = ProbeVaultPool { client };
    let vault_reader = Arc::new(match SecretVaultReader::new(pool, "system") {
        Ok(r) => r,
        Err(e) => {
            eprintln!("fabric-http failed: vault reader: {e}");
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
    let provider = MessageKeyProvider::new(
        key_reader,
        MESSAGE_KEY_PART_A,
        std::time::Duration::from_millis(500),
    );
    provider.refresh().await;
    set_message_key_source(provider);

    // sign exactly like the brick's own outbound client — service identity is
    // the brick's own code, same as the reference currentServiceCode().
    // user-context assertions (x-user-*) are sensitive headers — they ride
    // the sealed provenance blob, never the plaintext envelope: the verify
    // side deserializes them only inside a validly-signed request.
    let sensitive: Vec<(String, String)> = match extra_headers_json.as_deref() {
        Some(json) => match primebrick_core::ext_json_parse(json) {
            Ok(v) => v
                .as_object()
                .map(|o| {
                    o.iter()
                        .filter_map(|(k, val)| val.as_str().map(|s| (k.to_string(), s.to_string())))
                        .collect()
                })
                .unwrap_or_default(),
            Err(e) => {
                eprintln!("fabric-http failed: headers-json parse: {e}");
                std::process::exit(2);
            }
        },
        None => Vec::new(),
    };
    let signed = match sign_internal_request(
        "boilerplate",
        &method,
        &path,
        body.as_deref().map(str::as_bytes),
        Some(&sensitive),
        None,
        None,
    ) {
        Ok(h) => h,
        Err(e) => {
            eprintln!("fabric-http failed: signing: {}", e.message);
            std::process::exit(1);
        }
    };
    let mut headers = signed;
    headers.push((
        "user-agent".to_string(),
        "rs-fabric-pin-spec/1.0 (test harness)".to_string(),
    ));
    if let Some(pin) = pin {
        headers.push(("x-pb-instance-pin".to_string(), pin));
    }

    match http_get(&host, port, &method, &path, &headers, body.as_deref()).await {
        Ok((status, body)) => {
            println!("{status}");
            println!("{body}");
        }
        Err(e) => {
            eprintln!("fabric-http failed: {e}");
            std::process::exit(1);
        }
    }
}
