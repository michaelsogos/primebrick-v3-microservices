/**
 * probe-rotate-message-key — lane-rs measurement probe (RS-P4 harness tooling,
 * never machinery under test). Forces a REAL rotation of the fabric message
 * key by invoking the production engine `SecretVault.rotateIfNeeded` with
 * rotationMs=0 (always due) — same transaction shape, same advisory lock,
 * same window trim, same post-commit hint broadcast as the production timer
 * path. NEVER a simulated rotation: the INSERT, the lock and the hint are
 * the reference implementation's own byte-for-byte code path.
 *
 * Wiring notes:
 *  - the probe initializes the REAL MessageKeyProvider (reading the vault
 *    generations table directly, exactly like createMicroservice wiring
 *    does) because the rotation hint must be SEALED — an unsealed hint is
 *    undecodable junk for consumers and would invalidate the measurement.
 *  - bare-dependency resolution: this file lives outside the sdk tree, so
 *    `pg` is imported through the sdk lane clone's own node_modules by
 *    absolute path — everything else is sdk source imported by absolute
 *    path (resolution of sdk-internal imports anchors at the sdk files
 *    themselves, so they resolve normally).
 *
 * Usage (inside the specbox):  bun scripts/probe-rotate-message-key.mjs
 * Output:  ROTATED gen=<n>  |  NOT-ROTATED
 */
const SDK = "/mnt/host/d/git/primebrick/_lanes/rs/primebrick-v3-sdk";

const { default: pg } = await import(`${SDK}/node_modules/pg/lib/index.js`);
const { SecretVault, MESSAGE_KEY_MATERIAL_POLICY } = await import(`${SDK}/src/secrets/secret-vault.ts`);
const { MessageKeyProvider, setMessageKeyProvider } = await import(`${SDK}/src/nats/message-key-provider.ts`);
const { NatsClient } = await import(`${SDK}/src/nats/nats-client.ts`);

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://primebrick:primebrick_dev@postgres:5432/primebrick";
const NATS_URL = process.env.NATS_URL ?? "nats://nats:4222";
const REF = { scope: "global", name: "service_message_key_material" };

const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 2 });

try {
  // 1. key provider over the vault truth — the hint must be sealed.
  const reader = async () => {
    const res = await pool.query(
      "SELECT generation, material FROM system.secret_vault_generations WHERE scope=$1 AND name=$2",
      [REF.scope, REF.name],
    );
    if (res.rows.length === 0) return null;
    const generations = {};
    let maxGen = 0;
    for (const row of res.rows) {
      const g = Number(row.generation);
      generations[String(g)] = row.material;
      if (g > maxGen) maxGen = g;
    }
    return { generation: maxGen, generations };
  };
  const provider = new MessageKeyProvider(reader);
  await provider.refresh();
  if (!provider.ready()) {
    console.error("probe-rotate failed: key provider not ready after refresh");
    process.exit(1);
  }
  setMessageKeyProvider(provider);

  // 2. NATS up — the hint broadcast rides the governed static client.
  await NatsClient.getConnection(NATS_URL);

  // 3. the REAL engine — production policy shape, rotationMs=0 so the
  //    generation is always due. retentionMs stays the production 7-day
  //    window: the trim inside the tx is part of the measured behavior.
  const vault = new SecretVault({ pool, schema: "system", policies: [] });
  const res = await vault.rotateIfNeeded({ ...MESSAGE_KEY_MATERIAL_POLICY, rotationMs: 0 });
  if (res.rotated) {
    console.log(`ROTATED gen=${res.generation}`);
  } else {
    console.log("NOT-ROTATED");
  }
} finally {
  try { await NatsClient.close?.(); } catch { /* best effort */ }
  await pool.end().catch(() => {});
}
