/**
 * Rotation state machine — the piece-10 fork-C coordinator (ratified
 * contract, feature-field-security-fle.md — never reopen):
 *
 *   rotating → sweeping → retired
 *
 * - the KMS COORDINATES: it owns the state rows (PG-metadata, never Redis —
 *   piece 11 anatomy point 4), the anchor rewrap arithmetic, the retirement
 *   decision. Owner services rewrap their own schema — schema sovereignty
 *   is absolute, the KMS never touches a row outside `kms`.
 * - completion is derived by GROUND-TRUTH INSPECTION (D9.12): a schema is
 *   complete when zero stale-generation live rows exist in its crypto_keys.
 *   The per-schema metadata rows are the KMS's own projection of that
 *   inspection — never a cross-service write channel.
 * - retirement is NEVER forced: it happens only when every schema with a
 *   crypto_keys table (census by physical inspection — D9.10) is complete.
 *   A down service simply keeps the rotation honestly in-progress.
 *
 * Commit ordering arithmetic (crash-gap analysis — the mesh is volatile,
 * the anchor is durable):
 *   1. PG transaction FIRST: rewrap every in-window anchor generation with
 *      the new passphrase + write the new generation's anchor row + insert
 *      the rotation state row as `rotating`. A crash before this point
 *      leaves zero visible trace — the ceremony is still pending and
 *      abort-harmless covers it.
 *   2. mesh publish SECOND: the window (now including the new generation)
 *      lands in the Redis rendezvous. Ordering this AFTER the PG write
 *      closes the durability hole: root material never circulates without
 *      its DR copy existing first.
 *   3. transition to `sweeping` + fleet event LAST: propagation is the
 *      pull-trigger, never the truth — boot recovery re-drives both.
 *
 * Boot recovery: a `rotating` row means propagation may never have happened
 * — re-publish the mesh window, re-emit the event, transition. A `sweeping`
 * row means inspection must resume — the poll loop covers it. Every step is
 * idempotent by construction.
 */

import { randomUUID } from "node:crypto";
import { encodeMeshWindow } from "@primebrick/sdk";
import type { RedisMeshRootStore } from "@primebrick/sdk";
import { sealAnchorWithPassphrase } from "./anchor-seal.js";

/** Ports the rotation machine consumes — same injection doctrine as the
 *  ceremony machine: infra never owned here. */
export interface RotationPorts {
  pgQuery: (sql: string, params: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
  redisSet: (key: string, value: string) => Promise<void>;
  publishEvent: (subject: string) => Promise<void>;
  meshStore: RedisMeshRootStore;
  meshRendezvousKey: string;
  log: (message: string, meta: Record<string, unknown>) => void;
}

export interface RotationSchemaProgress {
  schema: string;
  complete: boolean;
  stale_rows: number;
}

export interface RotationStatus {
  rotation_id: string;
  generation: number;
  state: "rotating" | "sweeping";
  started_at: Date;
  schemas: RotationSchemaProgress[];
}

/** The rotation commit — invoked by the ceremony machine at the threshold.
 *  Idempotent by design: boot recovery may re-drive it when the commit
 *  crashed mid-sequence (the ceremony pending survives volatile-side until
 *  the machine scrubs it — re-driving converges to the same truth). */
export async function commitRotation(
  ports: RotationPorts,
  input: { passphrase: string; ceremonyId: string; generation: number; rootMaterial: Buffer },
): Promise<void> {
  const { passphrase, ceremonyId, generation, rootMaterial } = input;

  // 1. adopt the minted root into the RAM mesh — the window now spans the
  //    old generations AND the new one. wrap() picks current automatically,
  //    so new ciphertext is born into the new generation from this instant
  //    (piece 10.6 ratified).
  ports.meshStore.adoptRoot(generation, rootMaterial);

  // 2. the anchor rewrap arithmetic (D9.1): EVERY in-window generation gets
  //    re-wrapped with the NEW passphrase — the old passphrase may be lost
  //    (rotation trigger #3), so disaster recovery must work with the only
  //    passphrase anyone holds. The plaintext roots are available exactly
  //    now — the ceremony is the only moment new passphrase and old roots
  //    coexist accessibly. Rows whose material is absent from the window
  //    are left untouched honestly: their original passphrase is the only
  //    copy that can ever open them, and dropping them would be data death.
  const windowGens = ports.meshStore.windowGenerations();
  const rotationId = randomUUID();
  await ports.pgQuery("BEGIN", []);
  try {
    for (const gen of windowGens) {
      const material = ports.meshStore.rootFor(gen);
      if (material === null) continue;
      const wrapped = sealAnchorWithPassphrase(passphrase, material);
      await ports.pgQuery(
        `INSERT INTO galahad.root_anchor (generation, wrapped_root) VALUES ($1, $2)
         ON CONFLICT (generation) DO UPDATE SET wrapped_root = EXCLUDED.wrapped_root`,
        [gen, wrapped],
      );
    }
    // 3. the rotation state row — `rotating` because propagation has not
    //    happened yet inside this transaction. Singularity is enforced by
    //    the partial unique index: a second active rotation physically
    //    cannot coexist (D9.3).
    await ports.pgQuery(
      `INSERT INTO galahad.rotation (rotation_id, generation, state, ceremony_id) VALUES ($1, $2, 'rotating', $3)`,
      [rotationId, generation, ceremonyId],
    );
    await ports.pgQuery("COMMIT", []);
  } catch (err) {
    await ports.pgQuery("ROLLBACK", []);
    throw err;
  }

  // 4. mesh propagation AFTER the durable truth exists — the ordering that
  //    closes the volatility hole (root material never circulates in the
  //    mesh before its DR copy is anchored).
  await publishMeshWindow(ports);

  // 5. sweeping transition + fleet pull-trigger — the event carries the
  //    subject ONLY (piece 1 doctrine: never key material on the wire).
  await ports.pgQuery(`UPDATE galahad.rotation SET state = 'sweeping' WHERE rotation_id = $1 AND state = 'rotating'`, [
    rotationId,
  ]);
  await ports.publishEvent("galahad.rotation_committed");
  ports.log("rotation committed — sweep propagation issued", {
    tags: ["kms", "rotation"],
    rotation_id: rotationId,
    generation,
  });

  // the completion inspection starts NOW, in-process — retirement never
  // waits for a restart. Singular by construction, self-terminating at
  // retirement.
  startSweepInspectionLoop(ports);
  inspectRotation(ports).catch(() => undefined);
}

/** Publish the current RAM window as the rendezvous payload — the writer
 *  side of the D9.11 canonical shape. */
export async function publishMeshWindow(ports: RotationPorts): Promise<void> {
  const entries = new Map<number, Buffer>();
  for (const gen of ports.meshStore.windowGenerations()) {
    const material = ports.meshStore.rootFor(gen);
    if (material !== null) entries.set(gen, material);
  }
  await ports.redisSet(ports.meshRendezvousKey, encodeMeshWindow(entries));
}

/** Schema census by physical inspection (D9.10): any schema with a
 *  crypto_keys table is a sweep participant — self-maintaining as new
 *  services are born, never a hardcoded list to drift. */
export async function censusCryptoKeySchemas(ports: RotationPorts): Promise<string[]> {
  const { rows } = await ports.pgQuery(
    `SELECT table_schema FROM information_schema.tables
     WHERE table_name = 'crypto_keys' AND table_schema NOT IN ('pg_catalog', 'information_schema', 'kms')
     ORDER BY table_schema`,
    [],
  );
  return rows.map((r) => r.table_schema as string);
}

/** One inspection tick — derive per-schema completion from ground truth,
 *  project it into the metadata rows, and retire when total. Returns the
 *  live status projection (also used by the custody dashboard). Never
 *  throws for a missing rotation — absence is the steady state. */
export async function inspectRotation(ports: RotationPorts): Promise<RotationStatus | null> {
  const { rows } = await ports.pgQuery(
    `SELECT rotation_id, generation, state, started_at FROM galahad.rotation
     WHERE state IN ('rotating', 'sweeping') ORDER BY generation DESC LIMIT 1`,
    [],
  );
  const rotation = rows[0] as
    | { rotation_id: string; generation: number | string; state: "rotating" | "sweeping"; started_at: Date }
    | undefined;
  if (!rotation) return null;
  const generation = Number(rotation.generation);

  const schemas = await censusCryptoKeySchemas(ports);
  const progress: RotationSchemaProgress[] = [];
  for (const schema of schemas) {
    const { rows: staleRows } = await ports.pgQuery(
      `SELECT count(*)::text AS n FROM "${schema}".crypto_keys
       WHERE wrapped_dek IS NOT NULL
         AND substring(wrapped_dek from '^wrapped:v1:([0-9]+):')::int < $1`,
      [generation],
    );
    const stale = Number(staleRows[0]?.n ?? 0);
    const complete = stale === 0;
    progress.push({ schema, complete, stale_rows: stale });
    // the metadata projection — the KMS writes its own inspection truth,
    // idempotently. completed_at stamps the FIRST observed completion.
    await ports.pgQuery(
      `INSERT INTO galahad.rotation_schema (rotation_id, schema, completed_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (rotation_id, schema) DO UPDATE
         SET completed_at = CASE
           WHEN galahad.rotation_schema.completed_at IS NOT NULL THEN galahad.rotation_schema.completed_at
           ELSE EXCLUDED.completed_at
         END`,
      [rotation.rotation_id, schema, complete ? new Date().toISOString() : null],
    );
  }

  const status: RotationStatus = {
    rotation_id: rotation.rotation_id,
    generation,
    state: rotation.state,
    started_at: rotation.started_at,
    schemas: progress,
  };

  // retirement — ONLY at total completion, never forced (piece 10.5).
  if (rotation.state === "sweeping" && progress.length > 0 && progress.every((p) => p.complete)) {
    await retireRotation(ports, rotation.rotation_id, generation);
    return null; // retired — the active rotation no longer exists
  }
  return status;
}

/** Retirement arithmetic: the old generation leaves the mesh, the anchor,
 *  and the rendezvous — in that order of carefulness. After this point the
 *  fleet physically cannot unwrap anything of the retired generation, which
 *  is safe BECAUSE total completion means zero stale rows exist. */
async function retireRotation(ports: RotationPorts, rotationId: string, survivingGeneration: number): Promise<void> {
  // anchor first: drop every generation except the survivor — the DR copy
  // of the retired material ceases to exist, which is exactly the point of
  // retirement (keys die when their data no longer needs them).
  await ports.pgQuery(`DELETE FROM galahad.root_anchor WHERE generation <> $1`, [survivingGeneration]);

  // mesh window replacement — RAM first, then the rendezvous republish.
  const surviving = ports.meshStore.rootFor(survivingGeneration);
  if (surviving !== null) {
    ports.meshStore.replaceWindow(new Map([[survivingGeneration, surviving]]));
    await publishMeshWindow(ports);
  }

  await ports.pgQuery(`UPDATE galahad.rotation SET state = 'retired', retired_at = now() WHERE rotation_id = $1`, [rotationId]);
  await ports.publishEvent("galahad.rotation_retired");
  ports.log("rotation retired — old generation left the mesh, the anchor and the rendezvous", {
    tags: ["kms", "rotation"],
    rotation_id: rotationId,
    generation: survivingGeneration,
  });
}

/** Boot recovery — the crash-gap closure. Called once at KMS boot after the
 *  mesh sync: a `rotating` row means propagation may never have happened
 *  (re-publish + re-emit + transition); a `sweeping` row means inspection
 *  must resume. Everything idempotent — recovery on a healthy state is a
 *  no-op by construction. Returns the poll interval handle when a rotation
 *  is in-flight (the sweeping inspection loop), null otherwise. */
export async function recoverRotationAtBoot(ports: RotationPorts): Promise<NodeJS.Timeout | null> {
  const { rows } = await ports.pgQuery(
    `SELECT rotation_id, state FROM galahad.rotation WHERE state IN ('rotating', 'sweeping') LIMIT 1`,
    [],
  );
  const active = rows[0] as { rotation_id: string; state: string } | undefined;
  if (!active) return null;

  if (active.state === "rotating") {
    // crash-gap: the commit may have died between the PG transaction and
    // the propagation — re-drive both idempotently.
    ports.log("rotation boot recovery — re-driving propagation for a rotating-state row", {
      tags: ["kms", "rotation"],
      rotation_id: active.rotation_id,
    });
    await publishMeshWindow(ports);
    await ports.pgQuery(`UPDATE galahad.rotation SET state = 'sweeping' WHERE rotation_id = $1 AND state = 'rotating'`, [
      active.rotation_id,
    ]);
    await ports.publishEvent("galahad.rotation_committed");
  }

  // the sweeping inspection loop — the same machinery the commit path
  // starts in-process. One immediate tick — a boot into an already-complete
  // fleet retires fast.
  inspectRotation(ports).catch(() => undefined);
  return startSweepInspectionLoop(ports);
}

/** The sweeping inspection loop — poll-based completion derivation (D9.12:
 *  inspection is the truth; no completion event needs to be reliable).
 *  Started BOTH by boot recovery AND by the commit path itself: a rotation
 *  committed in a living process must inspect without waiting for a restart
 *  (the M9 in-session evidence — the state sat in sweeping with the fleet
 *  already complete). Singular per process by construction — a second start
 *  is the same loop, never a duplicate. Unref'd — custody never keeps a
 *  process alive. */
let inspectionLoop: NodeJS.Timeout | null = null;
export function startSweepInspectionLoop(ports: RotationPorts): NodeJS.Timeout {
  if (inspectionLoop !== null) return inspectionLoop;
  const timer = setInterval(() => {
    inspectRotation(ports)
      .then((status) => {
        // retirement is terminal for the loop — inspectRotation returns null
        // both when nothing is in-flight and right after retiring; the next
        // rotation's commit restarts the loop through the same guard.
        if (status === null && inspectionLoop !== null) {
          clearInterval(inspectionLoop);
          inspectionLoop = null;
        }
      })
      .catch((err) => {
        ports.log("rotation inspection tick failed — will retry next tick", {
          tags: ["kms", "rotation"],
          error: err instanceof Error ? err.message : String(err),
        });
      });
  }, 5000);
  timer.unref();
  inspectionLoop = timer;
  return timer;
}
