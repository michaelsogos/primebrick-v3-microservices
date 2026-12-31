//! db-meta-resign — re-sign db-meta/MANIFEST.json after any patch edit.
//! Mirror of the python template's db-meta/resign.py — composition of the
//! published dal-pg primitives (sha256 over EOL-normalized patch text,
//! ed25519 over canonical json), zero reimplemented crypto or hashing: the
//! signer can never drift from the boot-time fail-closed verifier.
//!
//! Usage from the brick root (inside the dev container or any cargo):
//!
//!     cargo run --bin db-meta-resign
//!
//! The private key is dev-only and never committed: db-meta/.signing-key
//! holds the raw base64 PKCS8-DER key on one line. keys.json carries the
//! public half in the dev keyring.

use std::process::ExitCode;

use primebrick_core::{Value, ext_json_parse, ext_json_stringify, instant_iso_millis};
use primebrick_dal_pg::migrations::engine::{normalize_patch_eol, sha256_hex};
use primebrick_dal_pg::migrations::manifest::sign_manifest;

fn main() -> ExitCode {
    match run() {
        Ok(report) => {
            println!("{report}");
            ExitCode::SUCCESS
        }
        Err(message) => {
            eprintln!("resign: {message}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<String, String> {
    let db_meta = std::env::current_dir()
        .map_err(|e| format!("cwd: {e}"))?
        .join("db-meta");
    let patches_dir = db_meta.join("patches");
    let key_path = db_meta.join(".signing-key");
    let manifest_path = db_meta.join("MANIFEST.json");

    let private_key = std::fs::read_to_string(&key_path)
        .map_err(|_| {
            "no signing key found at db-meta/.signing-key — dev-only key, \
             never committed (mirror of the python resign flow)"
                .to_string()
        })?
        .trim()
        .to_string();

    // scan + hash — sorted order is the provenance order, verbatim python
    let mut names: Vec<String> = Vec::new();
    let entries = std::fs::read_dir(&patches_dir)
        .map_err(|e| format!("{}: {e}", patches_dir.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("readdir: {e}"))?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name.ends_with(".sql") {
            names.push(name);
        }
    }
    names.sort();
    let mut patch_entries: Vec<(String, Value)> = Vec::new();
    for name in &names {
        let text = std::fs::read_to_string(patches_dir.join(name))
            .map_err(|e| format!("{name}: {e}"))?;
        let bare = name.strip_suffix(".sql").unwrap_or(name).to_string();
        patch_entries.push((
            bare,
            Value::string(sha256_hex(&normalize_patch_eol(&text))),
        ));
    }

    // carry version/key_id forward from the old manifest — never re-decided
    let old_text = std::fs::read_to_string(&manifest_path)
        .map_err(|e| format!("{}: {e}", manifest_path.display()))?;
    let old = ext_json_parse(&old_text).map_err(|e| format!("MANIFEST.json parse: {e}"))?;
    let mut body_entries: Vec<(String, Value)> = match &old {
        Value::Object(entries) => entries
            .iter()
            .filter(|(n, _)| *n != "signature" && *n != "issued_at" && *n != "patches")
            .map(|(k, v)| (k.to_string(), v.clone()))
            .collect(),
        _ => return Err("MANIFEST.json: expected a JSON object".to_string()),
    };
    body_entries.push((
        "issued_at".to_string(),
        Value::string(instant_iso_millis(&time::OffsetDateTime::now_utc())),
    ));
    body_entries.push(("patches".to_string(), Value::object(patch_entries)));

    let signed = sign_manifest(&Value::object(body_entries), &private_key)
        .map_err(|e| e.message)?;
    let mut out = ext_json_stringify(&signed, Some(1));
    out.push('\n');
    std::fs::write(&manifest_path, out).map_err(|e| format!("write MANIFEST.json: {e}"))?;

    let key_id = match &old {
        Value::Object(entries) => entries
            .iter()
            .find(|(n, _)| *n == "key_id")
            .and_then(|(_, v)| match v {
                Value::Str(s) => Some(s.clone()),
                _ => None,
            })
            .unwrap_or_default(),
        _ => String::new(),
    };
    Ok(format!("resigned: {} patches, key {key_id}", names.len()))
}
