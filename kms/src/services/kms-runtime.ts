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
} from "@primebrick/sdk";
import { getDal } from "../db/dal.js";
import { runGenesis } from "./genesis-engine.js";
import { CeremonyMachine } from "./ceremony-machine.js";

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
    const res = await pool.query("SELECT 1 FROM kms.root_anchor LIMIT 1");
    return res.rows.length > 0;
  };

  /** Pull-trigger fleet notification — the payload NEVER carries key
   *  material. Transport failure warns but never blocks custody: adoption
   *  is pull-based at boot, the event is a live-consumer optimization. */
  const publishPullTrigger = async (subject: string): Promise<void> => {
    try {
      await NatsClient.publish(subject, { at: new Date().toISOString() });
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
  store.adoptRoot(outcome.generation, outcome.rootMaterial);
  if (outcome.anchorSealed) {
    store.markAnchorSealed();
  }
  logger.info("kms mesh boot resolved", {
    tags: ["kms"],
    genesis_action: outcome.action,
    generation: outcome.generation,
    anchor_sealed: outcome.anchorSealed,
  });

  const ceremony = new CeremonyMachine({
    pgInsert: async (row) => {
      await pool.query(
        'INSERT INTO kms.ceremony_ledger (kind, share_index, recipient, code_fingerprint) VALUES ($1, $2, $3, $4)',
        [
          typeof row.kind === "string" ? row.kind : "unknown",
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
    sendShareEmail: async (to, share, code) => {
      // The fixture capture is the dev truth channel — captured BEFORE the
      // transport attempt so the proof never depends on the mail lane.
      if (KMS_FIXTURE_ENABLED) {
        fixtureOutbox.push({ to, share_index: fixtureOutbox.length + 1, code });
      }
      try {
        await NatsClient.publish("emailsender.send", {
          request_id: randomUUID(),
          template_code: "kms_ceremony_share",
          to: [to],
          variables: { share, code },
        });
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
    writeAnchor: async (row) => {
      await pool.query(
        'INSERT INTO kms.root_anchor (generation, wrapped_root) VALUES ($1, $2) ON CONFLICT (generation) DO NOTHING',
        [row.generation, row.wrapped_root],
      );
      store.markAnchorSealed();
    },
  });

  runtime = { store, provider: new InternalKmsProvider(store), ceremony, genesisAction: outcome.action };
}
