/**
 * fabric-bytepath-probe — governed internal bytepath caller for test harnesses.
 *
 * Runs INSIDE a fabric container. Signs every request with the real internal
 * proof-of-possession machinery (internalFetch → signInternalRequest) keyed by
 * the same vault-derived material the bricks use — the only legitimate way
 * through a brick's transport-edge provenance wall (raw unsigned fetches get
 * 401 AUTH_SIGNATURE_MISSING by design).
 *
 * The `--service` parameter selects the SIGNING identity: signing keys are
 * derived per-service from the shared vault-backed message-key material, so
 * this harness emits wire-identical traffic to what the named brick would
 * produce — same bytes, same signature shape, same verification path.
 *
 * Usage:
 *   bun scripts/fabric-bytepath-probe.mjs '<json-batch>'
 *
 * Batch shape: { ops: [op, ...] } — one vault bootstrap, N operations (the
 * virtiofs module-load cost is paid once, never per call). Every op carries
 * its own `service` — the signing identity is switched per op:
 *
 *   { op: "init-upload",   service, base, key, mime, size_bytes, extra? }  → POST machine_upload_init
 *   { op: "put-bytes",     service, url, hex }                             → PUT binary to the ticketed upload_url
 *   { op: "init-download", service, base, object_uuid }                    → POST machine_download_init
 *   { op: "download",      service, url }                                  → GET download_url — body base64
 *   { op: "raw-unsigned",  url, method? }                                  → plain unsigned fetch — edge-wall witness
 *
 * Prints ONE JSON array on stdout: [{ status, body }, ...] aligned with ops —
 * the spec machine-parses it. Never throws mid-batch: a failing op records
 * status 0 with the error message as body, later ops still run.
 */
import pg from "pg";
import {
  MessageKeyProvider,
  SecretVaultReader,
  MESSAGE_KEY_MATERIAL_REF,
  setMessageKeyProvider,
  setCurrentServiceCode,
  configureInternalClient,
  internalFetch,
} from "@primebrick/sdk";

const rawBatch = process.argv[2];
if (!rawBatch) {
  console.error("usage: bun scripts/fabric-bytepath-probe.mjs '<json-batch>'");
  process.exit(2);
}
const batch = JSON.parse(rawBatch);
if (!Array.isArray(batch.ops) || batch.ops.length === 0) {
  console.error("batch.ops must be a non-empty array");
  process.exit(2);
}

async function runOp(op, prior) {
  try {
    if (op.op === "raw-unsigned") {
      const res = await fetch(op.url, { method: op.method ?? "POST" });
      return { status: res.status, body: await res.text() };
    }
    setCurrentServiceCode(op.service);
    // Ticket chaining: `ticket_from: <op-index>` reads the ticket minted by a
    // prior op in the same batch — the byte-transport endpoints are the shared,
    // canonical ticketed surface (same mechanics as the user path).
    const chainTicket = () => {
      const src = prior[op.ticket_from];
      const json = src?.json;
      if (!json?.ticket) throw new Error(`ticket_from ${op.ticket_from}: no ticket in prior op result`);
      return json.ticket;
    };
    let res;
    if (op.op === "init-upload") {
      res = await internalFetch(`${op.base}/api/v1/actions/machine_upload_init`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: op.key, mime: op.mime, size_bytes: op.size_bytes, ...(op.extra ?? {}) }),
      });
      return { status: res.status, body: await res.text() };
    }
    if (op.op === "init-upload-user") {
      res = await internalFetch(`${op.base}/api/v1/actions/machine_user_upload_init`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: op.key, mime: op.mime, size_bytes: op.size_bytes, ...(op.extra ?? {}) }),
      });
      return { status: res.status, body: await res.text() };
    }
    if (op.op === "put-bytes") {
      const ticket = op.ticket ?? chainTicket();
      res = await internalFetch(`${op.base}/api/v1/actions/upload_object?ticket=${encodeURIComponent(ticket)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: Buffer.from(op.hex, "hex"),
      });
      return { status: res.status, body: await res.text() };
    }
    if (op.op === "init-download") {
      res = await internalFetch(`${op.base}/api/v1/actions/machine_download_init`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ object_uuid: op.object_uuid }),
      });
      return { status: res.status, body: await res.text() };
    }
    if (op.op === "download") {
      const ticket = op.ticket ?? chainTicket();
      res = await internalFetch(`${op.base}/api/v1/actions/download_object?ticket=${encodeURIComponent(ticket)}`, { method: "GET" });
      const buf = Buffer.from(await res.arrayBuffer());
      return { status: res.status, body: buf.toString("base64") };
    }
    return { status: 0, body: `unknown op: ${op.op}` };
  } catch (error) {
    return { status: 0, body: `op failed: ${error?.message ?? error}` };
  }
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
try {
  const vaultReader = new SecretVaultReader({ pool, schema: "system" });
  const provider = new MessageKeyProvider(() => vaultReader.readGenerations(MESSAGE_KEY_MATERIAL_REF));
  await provider.refresh();
  if (!provider.ready()) {
    console.error("message-key provider not ready — vault material missing");
    process.exit(1);
  }
  setMessageKeyProvider(provider);
  configureInternalClient(() => ({ "User-Agent": "fabric-bytepath-probe/1.0 (test harness)" }));

  const results = [];
  for (const op of batch.ops) {
    const r = await runOp(op, results);
    try { r.json = JSON.parse(r.body); } catch { /* binary/non-json body */ }
    results.push(r);
  }
  console.log(JSON.stringify(results.map(({ status, body }) => ({ status, body }))));
  process.exit(0);
} catch (error) {
  console.error(`fabric-bytepath-probe failed: ${error?.message ?? error}`);
  process.exit(1);
} finally {
  pool.end().catch(() => {});
}
