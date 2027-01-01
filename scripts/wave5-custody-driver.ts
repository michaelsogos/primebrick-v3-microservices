/**
 * wave-5 custody driver — runs INSIDE the lane lancelot container.
 * One process, all scenes: exercises the REAL SDK vault engine + reader
 * against the REAL substrate on a dedicated test ref no consumer ever reads.
 * Wire: JSON lines on stdout — {scene, ok, detail}.
 */
import {
  SecretVault,
  SecretVaultReader,
  deriveMessageKey,
  MESSAGE_KEY_PART_A,
  MESSAGE_KEY_MATERIAL_POLICY,
  RedisMeshRootStore,
  syncMeshFromInfra,
  sealEnvelope,
  openEnvelope,
  extJsonParse,
} from "../../primebrick-v3-sdk/src/index.js";
import pg from "pg";
import net from "node:net";

const PGURL = process.env.DATABASE_URL!;
const REDIS_HOST = process.env.REDIS_HOST ?? "redis";
const REDIS_PORT = Number(process.env.REDIS_PORT ?? 6379);
const TEST_REF = { scope: "global", name: "spec_wave5_message_key_material" };

function emit(scene: string, ok: boolean, detail: unknown) {
  process.stdout.write(JSON.stringify({ scene, ok, detail }) + "\n");
}

/** Minimal dependency-free Redis GET — RESP protocol, bulk-string reply. */
function redisGet(key: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: REDIS_HOST, port: REDIS_PORT });
    let buf = Buffer.alloc(0);
    const cmd = `*2\r\n$3\r\nGET\r\n$${Buffer.byteLength(key)}\r\n${key}\r\n`;
    const timer = setTimeout(() => { sock.destroy(); reject(new Error("redis timeout")); }, 5000);
    sock.on("connect", () => sock.write(cmd));
    sock.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length >= 1 && buf[0] === 36) {
        const firstNl = buf.indexOf("\r\n");
        if (firstNl > 0) {
          const len = Number(buf.subarray(1, firstNl).toString());
          if (len === -1) {
            clearTimeout(timer);
            sock.destroy();
            resolve(null);
            return;
          }
          if (buf.length >= firstNl + 2 + len + 2) {
            clearTimeout(timer);
            sock.destroy();
            resolve(buf.subarray(firstNl + 2, firstNl + 2 + len).toString());
          }
        }
      }
    });
    sock.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

const testPolicy = { ...MESSAGE_KEY_MATERIAL_POLICY, ref: TEST_REF };

async function main() {
  const pool = new pg.Pool({ connectionString: PGURL, max: 3 });
  const q = (text: string, params?: unknown[]) => pool.query(text, params);
  const readRows = async () =>
    (
      await q(`SELECT generation, material, crypto_scheme FROM system.secret_vault_generations WHERE scope=$1 AND name=$2 ORDER BY generation`, [
        TEST_REF.scope,
        TEST_REF.name,
      ])
    ).rows;
  const clearRef = async () =>
    q(`DELETE FROM system.secret_vault_generations WHERE scope=$1 AND name=$2`, [TEST_REF.scope, TEST_REF.name]);

  // ── INFRA: mesh sync from the real rendezvous
  const meshStore = new RedisMeshRootStore();
  const syncOutcome = await syncMeshFromInfra(meshStore, { redisGet, anchorExists: async () => true });
  emit("mesh-sync", syncOutcome.action === "adopted", { action: syncOutcome.action, generation: syncOutcome.generation });

  // teardown-first — deterministic start state
  await clearRef();

  const reader = new SecretVaultReader({ pool: pool as never, schema: "system", meshStore } as never);

  // ── S1: gate absent/off — rotation writes raw-v1 exactly as today (graduation invariant)
  {
    const vault = new SecretVault({
      pool: pool as never,
      schema: "system",
      policies: [testPolicy],
      publishHint: async () => {},
      meshStore,
      wrapGate: async () => false,
    } as never);
    await vault.ensureAll();
    const rows = await readRows();
    const row = rows[0];
    const isRaw = row && row.crypto_scheme === "raw-v1" && !String(row.material).startsWith("wrapped:v1:");
    emit("s1-gate-off-raw", Boolean(isRaw) && rows.length === 1, { scheme: row?.crypto_scheme, rows: rows.length });
  }

  // ── S2: reader tolerance on raw rows — plaintext passes through unchanged
  {
    const material = await reader.readGenerations(TEST_REF);
    const values = material ? Object.values(material.generations) : [];
    const plausible = values.length > 0 && values.every((v) => !v.startsWith("wrapped:v1:") && v.length > 30);
    emit("s2-reader-raw-tolerance", plausible, { count: values.length });
  }

  // ── S3: gate ON — rotation writes wrapped:v1 self-describing blobs
  {
    await clearRef();
    const vault = new SecretVault({
      pool: pool as never,
      schema: "system",
      policies: [testPolicy],
      publishHint: async () => {},
      meshStore,
      wrapGate: async () => true,
    } as never);
    await vault.ensureAll();
    const rows = await readRows();
    const row = rows[0];
    const wrapped = row && String(row.material).startsWith("wrapped:v1:") && row.crypto_scheme === "wrapped:v1";
    emit("s3-gate-on-wrapped", Boolean(wrapped), { scheme: row?.crypto_scheme, prefix: String(row?.material ?? "").slice(0, 24) });
  }

  // ── S4: backup immunity — the raw stored string does NOT yield the bus key:
  //         derivation from the stored field differs from derivation from the
  //         unwrapped material, and the plaintext never appears in the row.
  {
    const rows = await readRows();
    const row = rows[0];
    const material = await reader.readGenerations(TEST_REF);
    const gen = String(row.generation);
    const plaintext = material?.generations?.[gen];
    if (!plaintext) {
      emit("s4-backup-immunity", false, { reason: "reader yielded no plaintext" });
    } else {
      const keyFromStored = await deriveMessageKey(MESSAGE_KEY_PART_A, String(row.material), Number(gen));
      const keyFromUnwrapped = await deriveMessageKey(MESSAGE_KEY_PART_A, plaintext, Number(gen));
      const differ = Buffer.from(keyFromStored).toString("hex") !== Buffer.from(keyFromUnwrapped).toString("hex");
      const noPlaintextInRow = !String(row.material).includes(plaintext.slice(0, 16));
      emit("s4-backup-immunity", differ && noPlaintextInRow, { differ, noPlaintextInRow });
    }
  }

  // ── S5: migration runner — planted raw rows with KNOWN material rewrapped in
  //         place; unwrap restores the exact original material bytes.
  {
    await clearRef();
    const known1 = "knownMaterialOneAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const known2 = "knownMaterialTwoBBBBBBBBBBBBBBBBBBBBBBBBBB";
    await q(
      `INSERT INTO system.secret_vault_generations (scope, name, generation, material, rotated_at, crypto_scheme) VALUES ($1,$2,9001,$3,now(),'raw-v1')`,
      [TEST_REF.scope, TEST_REF.name, known1],
    );
    await q(
      `INSERT INTO system.secret_vault_generations (scope, name, generation, material, rotated_at, crypto_scheme) VALUES ($1,$2,9002,$3,now(),'raw-v1')`,
      [TEST_REF.scope, TEST_REF.name, known2],
    );
    const vault = new SecretVault({
      pool: pool as never,
      schema: "system",
      policies: [testPolicy],
      publishHint: async () => {},
      meshStore,
      wrapGate: async () => true,
    } as never);
    const migrateFn = (vault as unknown as { migrateToWrapped?: (ref: { scope: string; name: string }) => Promise<{ migrated: number }> })
      .migrateToWrapped;
    const migrated = migrateFn ? await migrateFn.call(vault, TEST_REF) : undefined;
    const rows = await readRows();
    const allWrapped = rows.length === 2 && rows.every((r) => String(r.material).startsWith("wrapped:v1:") && r.crypto_scheme === "wrapped:v1");
    const material = await reader.readGenerations(TEST_REF);
    const restored = material?.generations?.["9001"] === known1 && material?.generations?.["9002"] === known2;
    emit("s5-migration-rewrap", Boolean(allWrapped && restored && (migrated?.migrated ?? 0) === 2), {
      allWrapped,
      restored,
      migrated: migrated?.migrated,
      rows: rows.length,
    });
  }

  // ── S6: reader WITHOUT mesh root on wrapped rows — typed error, never silent
  {
    const bareReader = new SecretVaultReader({ pool: pool as never, schema: "system" } as never);
    let code = "";
    try {
      await bareReader.readGenerations(TEST_REF);
    } catch (e) {
      code = e instanceof Error ? e.message : String(e);
    }
    emit("s6-no-mesh-typed-error", code.includes("VAULT_UNWRAP"), { code: code.slice(0, 90) });
  }

  // ── S7: envelope roundtrip — key derived from unwrapped material seals/opens byte-exact
  {
    const material = await reader.readGenerations(TEST_REF);
    const gen = material!.generation;
    const plaintext = material!.generations[String(gen)];
    const key = await deriveMessageKey(MESSAGE_KEY_PART_A, plaintext, gen);
    const payload = { proof: "wave5-custody", n: 42 };
    const sealedString = await sealEnvelope(key, gen, payload, {});
    const envelope = extJsonParse(sealedString) as never;
    const opened = await openEnvelope(envelope, (g) => (g === gen ? key : null));
    const pl = opened?.payload as { proof?: unknown; n?: unknown } | undefined;
    emit("s7-envelope-roundtrip", pl?.proof === "wave5-custody" && Number(pl?.n) === 42, { gen });
  }

  // ── S8: cross-language custody plant — ONE wrapped row written by the TS
  //         writer stays behind for the python probe: the proof that python
  //         services open what the TS custody machinery seals. Known material,
  //         dedicated high generation no publisher ever uses. The row is
  //         deleted by the python probe after verification (zero-residue
  //         chain); a crashed run leaves it for the next run's teardown-first.
  const XLANG_GEN = 9500;
  const XLANG_MATERIAL = "xlangKnownMaterialCCCCCCCCCCCCCCCCCCCCCCCCCC";
  {
    await q(
      `INSERT INTO system.secret_vault_generations (scope, name, generation, material, rotated_at, crypto_scheme) VALUES ($1,$2,$3,$4,now(),'raw-v1')
       ON CONFLICT (scope, name, generation) DO NOTHING`,
      [TEST_REF.scope, TEST_REF.name, XLANG_GEN, XLANG_MATERIAL],
    );
    const vault = new SecretVault({
      pool: pool as never,
      schema: "system",
      policies: [testPolicy],
      publishHint: async () => {},
      meshStore,
      wrapGate: async () => true,
    } as never);
    const migrateFn = (vault as unknown as { migrateToWrapped?: (ref: { scope: string; name: string }) => Promise<{ migrated: number }> })
      .migrateToWrapped;
    if (migrateFn) await migrateFn.call(vault, TEST_REF);
    const row = (await readRows()).find((r) => Number(r.generation) === XLANG_GEN);
    const planted = row && String(row.material).startsWith("wrapped:v1:");
    emit("s8-xlang-plant", Boolean(planted), { generation: XLANG_GEN, prefix: String(row?.material ?? "").slice(0, 20) });
    // the reference derivation for the python byte-equality proof
    const xlangKey = await deriveMessageKey(MESSAGE_KEY_PART_A, XLANG_MATERIAL, XLANG_GEN);
    emit("xlang-reference-key", true, { hex: Buffer.from(xlangKey).toString("hex"), material: XLANG_MATERIAL, generation: XLANG_GEN });
  }

  // teardown — zero residue EXCEPT the xlang row (the python probe owns it)
  await q(`DELETE FROM system.secret_vault_generations WHERE scope=$1 AND name=$2 AND generation <> $3`, [TEST_REF.scope, TEST_REF.name, XLANG_GEN]);
  const residue = (await readRows()).filter((r) => Number(r.generation) !== XLANG_GEN).length;
  emit("teardown-zero-residue", residue === 0, { residue });

  await pool.end();
  process.exit(0);
}

main().catch((e) => {
  emit("driver-fatal", false, String(e?.stack ?? e));
  process.exit(1);
});
