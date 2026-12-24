/**
 * restore-provider-key — operational restoration of the Brevo api_key through
 * the CORRECT write path: dal.transaction hands a tx-scoped Repository whose
 * writes seal writeMode:"only" FLE columns automatically (custody port wired
 * by initDal + syncHeraldMesh). The plaintext enters via env, is never logged,
 * never persisted anywhere but the sealed column.
 *
 * Why this exists (2026-12-21 incident): the E2E harness overwrote the real
 * key with the literal string "fake" and an interrupted run never restored
 * it — the ratchet-of-doom. User re-supplied the live key in chat.
 */
import { createRedisClient } from "@primebrick/sdk";
import { initDal, syncHeraldMesh, getDal, openSecuredFieldForService } from "../src/db/dal.js";
import { ProviderEntity } from "../src/domain/entities/provider_entity.js";

const plaintext = process.env.BREVO_KEY_RESTORE;
if (!plaintext) throw new Error("BREVO_KEY_RESTORE env required");
const PROVIDER_UUID = "01a28896-ccea-7762-9f53-753f26cf6e22";

await createRedisClient("redis://redis:6379");
await initDal();
await syncHeraldMesh();

const dal = getDal() as never as {
  transaction: (fn: (tx: never) => Promise<unknown>) => Promise<unknown>,
  withClient: (fn: (c: { query: (s: string, p?: unknown[]) => Promise<{ rows: never[] }> }) => Promise<unknown>) => Promise<unknown>,
};

// version fetch for optimistic locking — plain metadata read, no secret
const existing = await (dal as never as { withClient: (fn: (c: { query: (s: string, p?: unknown[]) => Promise<{ rows: { version: number, uuid: string }[] }> }) => Promise<{ version: number, uuid: string } | null>) => Promise<unknown> }).withClient(async (c) => {
  const r = await c.query("SELECT uuid, version FROM herald.providers WHERE provider='brevo' AND deleted_at IS NULL LIMIT 1", []);
  return r.rows[0] ?? null;
}) as { version: number, uuid: string } | null;

let providerUuid = existing?.uuid ?? PROVIDER_UUID;
await dal.transaction(async (tx) => {
  const repo = tx as never as {
    update: (e: never, updates: Record<string, unknown>, opts: Record<string, unknown>) => Promise<unknown>,
    add: (e: never, entity: Record<string, unknown>, opts: Record<string, unknown>) => Promise<{ uuid: string }>,
  };
  if (existing) {
    await repo.update(ProviderEntity as never, { uuid: existing.uuid, api_key: plaintext, version: existing.version }, {
      actor: "system:restore-provider-key",
      matchBy: "uuid",
    });
  } else {
    // row physically gone (ratchet-spec incident 2026-12-21) — recreate through
    // the same governed add path: sealing identical, fresh subject/DEK.
    const added = await repo.add(ProviderEntity as never, {
      provider: "brevo",
      api_key: plaintext,
      api_endpoint: "https://api.brevo.com/v3",
      from_email: "tests@primebrick.dev",
      from_name: "Primebrick Dev",
    }, { actor: "system:restore-provider-key" });
    providerUuid = added.uuid;
  }
});

// verification round-trip: re-read the sealed ciphertext raw, open it through
// the sanctioned server-side port, compare IN MEMORY — output is boolean-only
const sealedRow = await (dal as never as { withClient: (fn: (c: { query: (s: string, p?: unknown[]) => Promise<{ rows: { api_key: string }[] }> }) => Promise<string>) => Promise<string> }).withClient(async (c) => {
  const r = await c.query("SELECT api_key FROM herald.providers_pii WHERE entity_uuid=$1", [providerUuid]);
  return r.rows[0]?.api_key ?? "";
});
if (!sealedRow.startsWith("enc:v1:")) throw new Error("RESTORE-FAILED: value is not FLE-sealed");
const opened = await openSecuredFieldForService({ subject: providerUuid, ciphertext: sealedRow });
console.log(`RESTORE-RESULT sealed=yes roundtrip=${opened === plaintext ? "MATCH" : "MISMATCH"} len=${plaintext.length}`);
process.exit(0);
