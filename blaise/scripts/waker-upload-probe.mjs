/**
 * waker-upload-probe — harness permanente della spec waker-avscan-wake.
 * Carica bytes nel drive personale di un utente dichiarato attraverso il
 * client governato del brick (T4 user-context write, machine-attributed) —
 * la stessa porta dei PDF generati. Stampa il JSON dell'identita' oggetto.
 *
 * Wiring HMAC obbligatorio (stesso di fabric-publish): internalFetch esige
 * il message-key provider — nel brick lo configura createMicroservice al
 * boot, qui lo cabla la sonda dal vault con la stessa catena governed.
 *
 * argv: user_uuid key
 */
import pg from "pg";
import {
  MessageKeyProvider,
  SecretVaultReader,
  MESSAGE_KEY_MATERIAL_REF,
  setMessageKeyProvider,
  configureInternalClient,
  buildUserAgent,
  detectPackageIdentity,
} from "@primebrick/sdk";
import { AvalonFileClient } from "../src/services/avalon-file-client.ts";

const [userUuid, key] = process.argv.slice(2);
if (!userUuid || !key) {
  console.error("usage: waker-upload-probe.mjs <user_uuid> <key>");
  process.exit(2);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const vaultReader = new SecretVaultReader({ pool, schema: "system" });
const provider = new MessageKeyProvider(() => vaultReader.readGenerations(MESSAGE_KEY_MATERIAL_REF));
await provider.refresh();
setMessageKeyProvider(provider);
configureInternalClient(() => ({ "User-Agent": buildUserAgent(detectPackageIdentity()) }));

const baseUrl = process.env.AVALON_BASE_URL ?? "http://avalon:3009";
const client = new AvalonFileClient(baseUrl);
const bytes = Buffer.from(`wake-chain probe ${new Date().toISOString()}\n`, "utf8");
const result = await client.uploadBytesForUser(userUuid, key, bytes, "text/plain");
console.log(JSON.stringify({ probe: "uploaded", object_uuid: result.object_uuid, version_uuid: result.version_uuid }));
await pool.end();
process.exit(0);
