/**
 * fabric-http — governed internal HTTP caller for test harnesses.
 *
 * Runs INSIDE a fabric container. Signs the request with the real internal
 * proof-of-possession machinery (internalFetch → signInternalRequest) keyed
 * by the same vault-derived material the bricks use — the only legitimate
 * way through the BE proxy's internal-class wall (raw unsigned fetches get
 * 401 AUTH_SIGNATURE_MISSING by design).
 *
 * Usage:
 *   bun fabric-http.mjs <url> [pin-instance-id]
 *
 * Prints `<status>` on line 1 and the body on the rest — the spec parses.
 */
import pg from "pg";
import {
  MessageKeyProvider,
  SecretVaultReader,
  MESSAGE_KEY_MATERIAL_REF,
  setMessageKeyProvider,
  configureInternalClient,
  internalFetch,
} from "@primebrick/sdk";

const [url, pin] = process.argv.slice(2);
if (!url) {
  console.error("usage: bun fabric-http.mjs <url> [pin-instance-id]");
  process.exit(2);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
try {
  const vaultReader = new SecretVaultReader({ pool, schema: "system" });
  const provider = new MessageKeyProvider(() => vaultReader.readGenerations(MESSAGE_KEY_MATERIAL_REF));
  await provider.refresh();
  setMessageKeyProvider(provider);
  configureInternalClient(() => ({ "User-Agent": "fabric-pin-spec/1.0 (test harness)" }));

  const headers = pin ? { "x-pb-instance-pin": pin } : {};
  const res = await internalFetch(url, { headers });
  const body = await res.text();
  console.log(String(res.status));
  console.log(body);
  process.exit(0);
} catch (error) {
  console.error(`fabric-http failed: ${error?.message ?? error}`);
  process.exit(1);
} finally {
  pool.end().catch(() => {});
}
