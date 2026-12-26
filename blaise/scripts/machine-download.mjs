// machine-download.mjs <object_uuid> — harness/spec utility: scarica i bytes
// di un oggetto avalon via machine bytepath (mesh interno) e li emette in
// stdout come base64. Bootstrap identico a fabric-publish.mjs: il key material
// del vault via SDK wiring — la provenance firmata e' quella vera dei brick.
import pg from "pg";
import {
  internalFetch,
  extJsonParse,
  extJsonStringify,
  MessageKeyProvider,
  SecretVaultReader,
  MESSAGE_KEY_MATERIAL_REF,
  setMessageKeyProvider,
  configureInternalClient,
  buildUserAgent,
  detectPackageIdentity,
} from "@primebrick/sdk";

const objectUuid = process.argv[2];
if (!objectUuid) {
  console.error("usage: bun scripts/machine-download.mjs <object_uuid>");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
try {
  const vaultReader = new SecretVaultReader({ pool, schema: "system" });
  const provider = new MessageKeyProvider(() => vaultReader.readGenerations(MESSAGE_KEY_MATERIAL_REF));
  await provider.refresh();
  setMessageKeyProvider(provider);
  configureInternalClient(() => ({ "User-Agent": buildUserAgent(detectPackageIdentity()) }));

  const base = process.env.AVALON_BASE_URL ?? "http://primebrick-avalon-dev:3009";
  const init = await internalFetch(`${base}/api/v1/actions/machine_download_init`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: extJsonStringify({ object_uuid: objectUuid }),
  });
  if (!init.ok) {
    console.error(`machine_download_init failed ${init.status}: ${(await init.text()).slice(0, 200)}`);
    process.exit(2);
  }
  const { ticket } = extJsonParse(await init.text());
  const dl = await internalFetch(`${base}/api/v1/actions/download_object?ticket=${encodeURIComponent(ticket)}`);
  if (!dl.ok) {
    console.error(`download_object failed ${dl.status}: ${(await dl.text()).slice(0, 200)}`);
    process.exit(3);
  }
  const buf = Buffer.from(await dl.arrayBuffer());
  process.stdout.write(buf.toString("base64"));
} finally {
  await pool.end().catch(() => {});
}
