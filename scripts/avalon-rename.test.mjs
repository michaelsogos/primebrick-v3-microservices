/**
 * avalon-rename.test.mjs — END-USER spec of the storage→avalon rename
 * (arch-dynamic-port-fabric R.17/R.18). The truth as the platform sees it:
 *
 *  - the brick answers as service "avalon", healthy, at the universal address
 *  - wire identity moves completely: registry, PG schema (carrying the
 *    platform vault custody with it), permission family, events namespace,
 *    i18n namespace, NATS system stream
 *  - the FLEET-WIDE vault default follows: every brick boots reading
 *    avalon.vault_entries — proven from inside a DIFFERENT brick (herald)
 *  - bytepath end-user truth: a real byte roundtrips through the public S3
 *    surface with a genuine SigV4-signed request — minted credential, byte
 *    identical on return; and the unsigned request is rejected
 *
 * Run: node --test scripts/avalon-rename.test.mjs
 */
import { execFileSync } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";

function shq(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", timeout: 30000, stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (e) {
    return `__ERR__ ${(e.stderr || e.message || "").toString().slice(0, 300)}`;
  }
}
function psql(sql) {
  return shq("docker", ["exec", "primebrick-postgres-18", "psql", "-U", "primebrick", "-d", "primebrick", "-tA", "-c", sql]);
}

const BASE = "http://127.0.0.1:3009";

async function http(method, path, headers = {}, body) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(`${BASE}${path}`, { method, headers, body, signal: ctrl.signal });
    clearTimeout(t);
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, body: buf };
  } catch (e) {
    return { status: 0, body: Buffer.from(String(e).slice(0, 120)) };
  }
}

// ── SigV4 signer — self-consistent scope (the verifier inverts the received
// scope, so any region/service pair signs correctly; AWS shape honored). ──
function sigv4({ method, path, secretKey, accessKeyId, region = "us-east-1", service = "s3", payload, host }) {
  const amzDate = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = createHash("sha256").update(payload ?? Buffer.alloc(0)).digest("hex");
  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = [method, path, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, createHash("sha256").update(canonicalRequest).digest("hex")].join("\n");
  const kDate = createHmac("sha256", `AWS4${secretKey}`).update(dateStamp).digest();
  const kRegion = createHmac("sha256", kDate).update(region).digest();
  const kService = createHmac("sha256", kRegion).update(service).digest();
  const kSigning = createHmac("sha256", kService).update("aws4_request").digest();
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");
  return {
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    "x-amz-date": amzDate,
    "x-amz-content-sha256": payloadHash,
  };
}

function mintInsideContainer() {
  const out = shq("docker", [
    "exec", "primebrick-avalon-dev",
    "bun", "/mnt/host/d/git/primebrick/primebrick-us-v3/avalon/scripts/avalon-mint-credential.mjs",
  ]);
  if (out.startsWith("__ERR__")) return { err: out };
  try {
    return JSON.parse(out.split("\n").pop());
  } catch {
    return { err: `unparseable mint output: ${out.slice(0, 200)}` };
  }
}

test("V1: brick answers /health as service avalon — green, live identity", async () => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 5000);
  let body;
  try {
    const res = await fetch(`${BASE}/health`, { signal: ctrl.signal });
    body = await res.json();
  } catch (e) {
    body = { __err: String(e).slice(0, 100) };
  } finally {
    clearTimeout(t);
  }
  assert.equal(body.__err, undefined, `health fetch failed: ${body.__err}`);
  assert.equal(body.service, "avalon", `service is not avalon: ${body.service}`);
  assert.equal(body.ok, true, `overall health not green: ${JSON.stringify(body).slice(0, 250)}`);
  assert.ok(body.instance_id && body.instance_id.length >= 8, "instance_id missing");
});

test("V2: registry — exactly one online avalon at the universal address, zero storage rows", () => {
  const rows = psql(
    "select count(*) || '|' || string_agg(base_url, ',') from public.service_registry where code='avalon' and status='online'",
  );
  const [count, urls] = rows.split("|");
  assert.equal(count, "1", `avalon online rows: ${rows}`);
  assert.equal(urls, "http://host.docker.internal:3009", `avalon base_url: ${urls}`);
  const ghost = psql("select count(*) from public.service_registry where code='storage'");
  assert.equal(ghost, "0", `storage wire-identity rows survive: ${ghost}`);
});

test("V3: schema avalon owns the machinery — bytepath + vault custody travel together; schema storage gone", () => {
  const tables = psql(
    "select count(*) from information_schema.tables where table_schema='avalon' and table_name in ('vault_entries','crypto_keys','objects','s3_credentials','config_entries','translations','namespaces','multipart_uploads')",
  );
  assert.equal(tables, "8", `avalon machinery tables present: ${tables}/8`);
  const old = psql("select count(*) from information_schema.schemata where schema_name='storage'");
  assert.equal(old, "0", "schema storage still exists");
});

test("V4: vault continuity fleet-wide — a DIFFERENT brick resolves secrets through the new default schema", () => {
  // The SDK default `deps.schema ?? <default>` governs every brick's boot.
  // Proof: inside herald (never restarted by hand for this spec), the SDK
  // VaultSecrets with NO schema override reads a real key — possible only
  // if the default now points at avalon AND the custody tables traveled.
  const out = shq("docker", [
    "exec", "primebrick-herald-dev",
    "bun", "/mnt/host/d/git/primebrick/primebrick-us-v3/avalon/scripts/vault-default-probe.mjs",
  ]);
  assert.ok(!out.startsWith("__ERR__"), `probe run failed: ${out.slice(0, 200)}`);
  const line = out.split("\n").pop() ?? "";
  let parsed;
  try {
    parsed = JSON.parse(line);
  } catch {
    parsed = { ok: false, error: `unparseable: ${out.slice(0, 160)}` };
  }
  assert.equal(parsed.ok, true, `vault default read failed inside herald: ${parsed.error ?? line.slice(0, 160)}`);
});

test("V5: translations namespace migrated — avalon.* keys live, zero storage.* keys survive", () => {
  const count = psql("select count(*) from avalon.translations where key like 'avalon.%'");
  assert.ok(Number(count) >= 270, `avalon.* translation rows: ${count} (expected >=270 migrated)`);
  const stale = psql("select count(*) from avalon.translations where key like 'storage.%'");
  assert.equal(stale, "0", `storage.* keys survive in translations: ${stale}`);
});

test("V6: events namespace follows — herald rules consume events.avalon.*, zero events.storage.* survive", () => {
  const stale = psql("select count(*) from herald.notification_rules where event_subject like 'events.storage.%'");
  assert.equal(stale, "0", `herald rules on the old namespace: ${stale}`);
  const migrated = psql("select count(*) from herald.notification_rules where event_subject like 'events.avalon.quarantine_case.%'");
  assert.ok(Number(migrated) >= 2, `herald avalon quarantine rules: ${migrated} (expected >=2)`);
});

test("V7 PROVA DEL 9: a real byte roundtrips the public S3 surface — SigV4 signed, byte-identical return", async (t) => {
  const mint = mintInsideContainer();
  assert.equal(mint.err, undefined, `credential mint failed: ${mint.err}`);
  assert.ok(mint.access_key_id && mint.secret_key, `mint payload incomplete: ${JSON.stringify(mint).slice(0, 150)}`);
  t.after(() => {
    if (mint.uuid) psql(`delete from avalon.s3_credentials where uuid='${mint.uuid}'`);
  });

  // The bucket IS a catalog namespace by design (authorizeNamespace resolves
  // bucket → namespaces.code) — the harness owns its lifecycle row, exactly
  // like the probe credential.
  const bucket = `avalonspec${randomBytes(4).toString("hex")}`;
  const nsUuid = randomBytes(16).toString("hex").replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, "$1-$2-$3-$4-$5");
  const nsOut = psql(
    `insert into avalon.namespaces (uuid, code, display_name, visibility, lifecycle_policy, status, created_at, created_by, updated_at, updated_by, version) values ('${nsUuid}', '${bucket}', 'avalon spec probe', 'private', '{}'::jsonb, 'active', now(), 'avalon-spec', now(), 'avalon-spec', 1) returning uuid`,
  );
  assert.ok(!nsOut.startsWith("__ERR__"), `namespace mint failed: ${nsOut}`);
  t.after(() => {
    psql(`delete from avalon.object_versions where object_uuid in (select uuid from avalon.objects where namespace_uuid='${nsUuid}')`);
    psql(`delete from avalon.objects where namespace_uuid='${nsUuid}'`);
    psql(`delete from avalon.namespaces where uuid='${nsUuid}'`);
  });

  const byteContent = Buffer.concat([Buffer.from("avalon-prova-del-9:"), randomBytes(64)]);
  const key = `probe-${randomBytes(6).toString("hex")}.bin`;
  const host = "127.0.0.1:3009";

  const putHeaders = sigv4({
    method: "PUT",
    path: `/svc/avalon/s3/${bucket}/${key}`,
    secretKey: mint.secret_key,
    accessKeyId: mint.access_key_id,
    payload: byteContent,
    host,
  });
  const put = await http("PUT", `/s3/${bucket}/${key}`, { ...putHeaders, host }, byteContent);
  assert.ok(put.status >= 200 && put.status < 300, `PUT failed: ${put.status} ${put.body.toString().slice(0, 200)}`);

  const getHeaders = sigv4({
    method: "GET",
    path: `/svc/avalon/s3/${bucket}/${key}`,
    secretKey: mint.secret_key,
    accessKeyId: mint.access_key_id,
    payload: Buffer.alloc(0),
    host,
  });
  const get = await http("GET", `/s3/${bucket}/${key}`, { ...getHeaders, host });
  assert.equal(get.status, 200, `GET failed: ${get.status} ${get.body.toString().slice(0, 200)}`);
  assert.ok(get.body.equals(byteContent), `byte mismatch — roundtrip not exact (got ${get.body.length}B of ${byteContent.length}B)`);
});

test("V8: the DMZ wall lives — unsigned S3 request rejected fail-closed", async () => {
  const res = await http("PUT", "/s3/avalon-spec-probe/unsigned.bin", { "content-type": "application/octet-stream" }, Buffer.from("x"));
  assert.ok(res.status === 401 || res.status === 403, `expected 401/403 wall, got ${res.status}: ${res.body.toString().slice(0, 120)}`);
});

test("V9: NATS system stream follows identity — AVALON stream on avalon.* jobs, no STORAGE stream on storage.*", () => {
  const out = shq("docker", [
    "exec", "primebrick-avalon-dev",
    "bun", "/mnt/host/d/git/primebrick/primebrick-us-v3/avalon/scripts/stream-probe.mjs",
  ]);
  assert.ok(!out.startsWith("__ERR__"), `stream probe failed: ${out.slice(0, 200)}`);
  const line = out.split("\n").pop() ?? "";
  let parsed;
  try {
    parsed = JSON.parse(line);
  } catch {
    parsed = {};
  }
  assert.equal(parsed.storage_stream_present, false, `old STORAGE stream survives: ${line.slice(0, 150)}`);
  assert.equal(parsed.avalon_stream_present, true, `AVALON stream missing: ${line.slice(0, 150)}`);
});
