/**
 * kms-runtime — wires the GREEN library layer (genesis engine, ceremony
 * machine, internal KMS provider) to the real substrate at boot.
 *
 * Binding invariants (feature-field-security-fle pieces 1/10/11):
 * - boot = adopt-or-genesis via the genesis engine: existing mesh state is
 *   ADOPTED, never regenerated (self-shredding impossible by construction);
 * - the passphrase NEVER persists in cleartext anywhere — the ceremony's
 *   pending state lives in volatile Redis only, scrubbed at commit/abort;
 * - the Redis rendezvous carries root material inside the trusted
 *   substrate; NATS events are pull-triggers that NEVER carry key material;
 * - emailsender publishing is fire-and-forget per the ratified state
 *   machine: the dev-fixture truth channel is the outbox capture, the real
 *   transport failure never silently blocks (it warns) — abort-harmless
 *   covers real-world distribution failure (operator re-initiates).
 */

import { randomUUID } from "node:crypto";
import {
  getRedisClient,
  NatsClient,
  logger,
  InternalKmsProvider,
  RedisMeshRootStore,
  buildNatsAuthHeaders,
  systemAuthUser,
  getAuthConfig,
} from "@primebrick/sdk";
import { getDal } from "../db/dal.js";
import { runGenesis } from "./genesis-engine.js";
import { CeremonyMachine } from "./ceremony-machine.js";
import { commitRotation, recoverRotationAtBoot, type RotationPorts } from "./rotation-machine.js";

/** Dev-fixture capture — the mailbox stand-in. In production these codes
 *  exist ONLY inside the emails; KMS_FIXTURE=1 is a dev/test-only mode. */
export interface FixtureMail {
  to: string;
  share_index: number;
  code: string;
}

export const KMS_FIXTURE_ENABLED = process.env.KMS_FIXTURE === "1";

const fixtureOutbox: FixtureMail[] = [];

export function getFixtureOutbox(): readonly FixtureMail[] {
  if (!KMS_FIXTURE_ENABLED) {
    throw new Error("fixture outbox is disabled — KMS_FIXTURE=1 dev mode only");
  }
  return fixtureOutbox;
}

export interface KmsRuntime {
  store: RedisMeshRootStore;
  provider: InternalKmsProvider;
  ceremony: CeremonyMachine;
  genesisAction: "generated" | "adopted";
}

let runtime: KmsRuntime | null = null;

export function getKmsRuntime(): KmsRuntime {
  if (runtime === null) {
    throw new Error("kms runtime not booted — onReady has not completed");
  }
  return runtime;
}

/** Boot wiring — runs inside createMicroservice onReady: NATS is connected,
 *  migrations applied, ConfigLoader live. Genesis resolution first, then
 *  the ceremony machine over the real ports. */
export async function bootKmsRuntime(): Promise<void> {
  const redis = getRedisClient();
  if (redis === null) {
    throw new Error(
      "redis rendezvous unavailable — the KMS mesh cannot boot without its substrate (fail-loud, never degraded-silent)",
    );
  }
  // standards-exempt: getPool — custody tables are physical infra (never
  // entities), raw parameterized SQL is the sanctioned seam
  const pool = getDal().getPool();

  const anchorExists = async (): Promise<boolean> => {
    const res = await pool.query("SELECT 1 FROM galahad.root_anchor LIMIT 1");
    return res.rows.length > 0;
  };

  /** Pull-trigger fleet notification — the payload NEVER carries key
   *  material. Transport failure warns but never blocks custody: adoption
   *  is pull-based at boot, the event is a live-consumer optimization. */
  const publishPullTrigger = async (subject: string): Promise<void> => {
    try {
      // ephemeral-lossy core publish, never the JetStream durable path: a
      // pull trigger is a live-consumer optimization by doctrine — boot
      // self-heal is the truth — and the durable path pays an ack timeout
      // for subjects no stream captures (the kms.* events are deliberately
      // streamless: nothing needs their persistence).
      await NatsClient.publishEphemeralLossy(subject, { at: new Date().toISOString() });
    } catch (err) {
      logger.warn("kms mesh event publish failed — pull doctrine means no custody impact", {
        tags: ["kms"],
        error: err,
      });
    }
  };

  const store = new RedisMeshRootStore();
  const outcome = await runGenesis({
    redisGet: async (key) => redis.get(key),
    redisSetNx: async (key, value) => (await redis.set(key, value, { NX: true })) === "OK",
    redisSet: async (key, value) => {
      await redis.set(key, value);
    },
    anchorExists,
    meshPublish: publishPullTrigger,
  });
  // window-wide adoption (D9.11): the rendezvous carries every generation
  // the fleet still needs — mid-rotation boots must converge the whole
  // window, not just current. Fresh genesis is single-entry by definition.
  if (outcome.window !== undefined) {
    store.replaceWindow(outcome.window);
  } else {
    store.adoptRoot(outcome.generation, outcome.rootMaterial);
  }
  if (outcome.anchorSealed) {
    store.markAnchorSealed();
  }
  logger.info("kms mesh boot resolved", {
    tags: ["kms"],
    genesis_action: outcome.action,
    generation: outcome.generation,
    anchor_sealed: outcome.anchorSealed,
  });

  // Rotation ports — the piece-10 coordinator wired to the same substrate.
  // pgQuery is the raw custody seam (standards-exempt like every custody
  // table access here); publishEvent is the same pull-trigger channel.
  const rotationPorts: RotationPorts = {
    pgQuery: async (sql, params) => {
      const res = await pool.query(sql, params as never[]);
      return { rows: res.rows as Record<string, unknown>[] };
    },
    redisSet: async (key, value) => {
      await redis.set(key, value);
    },
    publishEvent: publishPullTrigger,
    meshStore: store,
    meshRendezvousKey: "kms:mesh:root",
    log: (message, meta) => logger.info(message, meta),
  };

  const ceremony = new CeremonyMachine({
    pgInsert: async (row) => {
      await pool.query(
        'INSERT INTO galahad.ceremony_ledger (kind, ceremony_id, share_index, recipient, code_fingerprint) VALUES ($1, $2, $3, $4, $5)',
        [
          typeof row.kind === "string" ? row.kind : "unknown",
          typeof row.ceremony_id === "string" && row.ceremony_id.length > 0 ? row.ceremony_id : null,
          typeof row.share_index === "number" ? row.share_index : null,
          typeof row.recipient === "string" ? row.recipient : null,
          typeof row.code_fingerprint === "string" ? row.code_fingerprint : null,
        ],
      );
    },
    volatileSet: async (key, value) => {
      await redis.set(key, value);
    },
    volatileGet: async (key) => redis.get(key),
    volatileDelete: async (key) => {
      await redis.del(key);
    },
    sendShareEmail: async (to, share, code, shareIndex) => {
      // The fixture capture is the dev truth channel — captured BEFORE the
      // transport attempt so the proof never depends on the mail lane.
      if (KMS_FIXTURE_ENABLED) {
        fixtureOutbox.push({ to, share_index: shareIndex, code });
      }
      try {
        // Wire truth (M9 correction of the M8-era derivation): the LIVE
        // consumer is herald — subject `herald.send.email`, snake_case
        // contract (request_id/template_code/initiated_by, zod-validated
        // consumer-side). The canonical proof is the BE publisher
        // (email-sender.ts), mirrored EXACTLY here. The legacy
        // `emailsender.send` subject is a zombie stream whose consumer died
        // with the decommissioned service — it masked the wrong subject in
        // the M8 run while a stray legacy process was still alive, and its
        // death is what the M9 mailbox-driven spec caught. The two-layer
        // inbound model (sealed-envelope provenance + user RBAC) demands
        // the serialized AuthUser headers — a naked publish is denied
        // consumer-side before persistence. The identity on the wire is
        // the synthetic is_system user — the MACHINE distributes the
        // shares, not the initiating operator; the operator's initiation
        // is audited in the ceremony ledger.
        const authHeaders = buildNatsAuthHeaders(systemAuthUser("primebrick-galahad"), getAuthConfig());
        await NatsClient.publish(
          "herald.send.email",
          {
            request_id: randomUUID(),
            template_code: "kms_ceremony_share",
            to: [to],
            variables: { share, code },
            initiated_by: "primebrick-galahad",
          },
          authHeaders,
        );
      } catch (err) {
        // fire-and-forget per the ratified machine: a transport failure here
        // never silently blocks custody — abort-harmless covers the real
        // failure mode (operator aborts and re-initiates).
        logger.warn("share distribution publish failed — emailsender lane unreachable", {
          tags: ["kms"],
          error: err,
        });
      }
    },
    publishEvent: publishPullTrigger,
    rootMaterial: () => {
      const generation = store.currentGeneration();
      const root = generation === null ? null : store.rootFor(generation);
      if (root === null) {
        throw new Error("mesh root absent — the ceremony cannot seal an anchor over nothing");
      }
      return root;
    },
    rootGeneration: () => {
      const generation = store.currentGeneration();
      if (generation === null) {
        throw new Error("mesh generation absent — the ceremony cannot label an anchor over nothing");
      }
      return generation;
    },
    writeAnchor: async (row) => {
      await pool.query(
        'INSERT INTO galahad.root_anchor (generation, wrapped_root) VALUES ($1, $2) ON CONFLICT (generation) DO NOTHING',
        [row.generation, row.wrapped_root],
      );
      store.markAnchorSealed();
    },
    // rotation commit delegates to the piece-10 coordinator — adopt/rewrap/
    // state-entry/propagation ordering arithmetic lives there, never here.
    commitRotation: async (input) => {
      await commitRotation(rotationPorts, input);
    },
  });

  runtime = { store, provider: new InternalKmsProvider(store), ceremony, genesisAction: outcome.action };

  // rotation boot recovery — crash-gap closure (piece 10 fork C): a
  // rotating-state row re-drives propagation idempotently, a sweeping row
  // resumes the inspection loop. Never blocks boot completion on fleet
  // sweeps — the loop is a background unref'd timer.
  try {
    await recoverRotationAtBoot(rotationPorts);
  } catch (err) {
    // recovery failure is loud but never boot-fatal: the rotation state is
    // durable in PG, the next boot or the next inspect tick converges.
    logger.warn("rotation boot recovery failed — state is durable, convergence deferred", {
      tags: ["kms", "rotation"],
      error: err,
    });
  }
}

/** Is a rotation in-flight fleet-wide? — the PG-metadata singularity probe
 *  (D9.3). The route layer asks BEFORE minting any ceremony material; the
 *  partial unique index remains the physical backstop. */
export async function rotationInFlight(): Promise<boolean> {
  const pool = getDal().getPool();
  const res = await pool.query("SELECT 1 FROM galahad.rotation WHERE state IN ('rotating', 'sweeping') LIMIT 1");
  return res.rows.length > 0;
}

/** The custody dashboard truth — derived from GROUND TRUTH sources, never
 *  from RAM caches alone (feature-field-security-fle piece 11: the dashboard
 *  shows metadata — recipient + delivery state — NEVER content):
 *  - anchor seal/generation/timestamp: the PG anchor row itself (write-once,
 *    low-frequency read — a fresh query is always the truth, a RAM cache
 *    could only ever diverge);
 *  - pending ceremony: the volatile pending via the machine's reconstruction
 *    — restart-safe by construction;
 *  - last-ceremony recipient metadata: the append-only ledger scoped by the
 *    latest ceremony_committed marker row — exact across abort/redo cycles;
 *  - NEVER any key material: no passphrase (scrubbed at commit anyway), no
 *    share, no confirmation code — only fingerprints even exist in PG, and
 *    they never leave it. */
export interface CustodyStatus {
  mesh_root_present: boolean;
  anchor_sealed: boolean;
  generation: number | null;
  ceremony: import("./ceremony-machine.js").PendingCeremonyStatus | null;
  last_ceremony: {
    ceremony_id: string;
    committed_at: string;
    generation: number;
    recipients: { share_index: number; recipient: string; confirmed: boolean }[];
  } | null;
  /** The in-flight rotation truth — null in steady state. Per-schema
   *  completion is the fork-C sweep visibility contract (piece 10.5:
   *  "sweeping deve essere visibile in FE") — metadata only, never key
   *  material. */
  rotation: {
    rotation_id: string;
    generation: number;
    state: "rotating" | "sweeping";
    started_at: string;
    schemas: { schema: string; complete: boolean }[];
  } | null;
}

export async function custodyStatus(): Promise<CustodyStatus> {
  const rt = getKmsRuntime();
  // standards-exempt: getPool — custody tables are physical infra (never
  // entities), raw parameterized SQL is the sanctioned seam
  const pool = getDal().getPool();

  const anchor = await pool.query(
    "SELECT generation, created_at FROM galahad.root_anchor ORDER BY generation DESC LIMIT 1",
  );
  const anchorRow = anchor.rows[0] as { generation: number; created_at: Date } | undefined;

  const ceremony = await rt.ceremony.observe();

  let lastCeremony: CustodyStatus["last_ceremony"] = null;
  const committed = await pool.query(
    "SELECT ceremony_id, created_at FROM galahad.ceremony_ledger WHERE kind = 'ceremony_committed' ORDER BY id DESC LIMIT 1",
  );
  const committedRow = committed.rows[0] as { ceremony_id: string | null; created_at: Date } | undefined;
  if (committedRow?.ceremony_id && anchorRow) {
    const recipientRows = await pool.query(
      "SELECT share_index, recipient FROM galahad.ceremony_ledger WHERE kind = 'ceremony_recipient' AND ceremony_id = $1 ORDER BY share_index",
      [committedRow.ceremony_id],
    );
    const confirmationRows = await pool.query(
      "SELECT share_index FROM galahad.ceremony_ledger WHERE kind = 'ceremony_vl2_confirmation' AND ceremony_id = $1",
      [committedRow.ceremony_id],
    );
    const confirmedSet = new Set((confirmationRows.rows as { share_index: number }[]).map((r) => r.share_index));
    lastCeremony = {
      ceremony_id: committedRow.ceremony_id,
      committed_at: anchorRow.created_at.toISOString(),
      generation: anchorRow.generation,
      recipients: (recipientRows.rows as { share_index: number; recipient: string }[]).map((r) => ({
        share_index: r.share_index,
        recipient: r.recipient,
        confirmed: confirmedSet.has(r.share_index),
      })),
    };
  }

  // rotation projection — the piece-10 fork-C state machine truth, read
  // from the PG-metadata rows the inspection loop maintains. NEVER derived
  // from RAM: a mid-rotation KMS restart must show the identical truth.
  let rotation: CustodyStatus["rotation"] = null;
  const rotationRows = await pool.query(
    "SELECT rotation_id, generation, state, started_at FROM galahad.rotation WHERE state IN ('rotating', 'sweeping') ORDER BY generation DESC LIMIT 1",
  );
  const activeRotation = rotationRows.rows[0] as
    | { rotation_id: string; generation: number; state: "rotating" | "sweeping"; started_at: Date }
    | undefined;
  if (activeRotation) {
    const schemaRows = await pool.query(
      "SELECT schema, completed_at FROM galahad.rotation_schema WHERE rotation_id = $1 ORDER BY schema",
      [activeRotation.rotation_id],
    );
    rotation = {
      rotation_id: activeRotation.rotation_id,
      generation: Number(activeRotation.generation),
      state: activeRotation.state,
      started_at: activeRotation.started_at.toISOString(),
      schemas: (schemaRows.rows as { schema: string; completed_at: Date | null }[]).map((r) => ({
        schema: r.schema,
        complete: r.completed_at !== null,
      })),
    };
  }

  return {
    mesh_root_present: rt.store.currentGeneration() !== null,
    anchor_sealed: anchorRow !== undefined,
    generation: anchorRow?.generation ?? rt.store.currentGeneration(),
    ceremony,
    last_ceremony: lastCeremony,
    rotation,
  };
}
