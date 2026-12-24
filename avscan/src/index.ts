/**
 * avscan — ephemeral L3 ClamAV scan worker (arch-object-storage S4.5,
 * writeback rework 2026-12-18).
 *
 * Lifecycle: the container is started by the waker when scan work exists,
 * drains the AVSCAN stream through a durable JetStream consumer, PUBLISHES
 * verdict facts back onto the stream, and exits on its own after the idle
 * window without activity — the cost-at-rest of deep scanning is zero by
 * construction (arch-service-tiering Parte G).
 *
 * PURITY CONTRACT: this worker never writes any database row and never
 * reads the storage schema — scan verdicts travel as facts on the wire and
 * the storage service owns the writeback inside its governed write path
 * (audit columns, entity events, tenant authority). The ONLY pg touch left
 * is the fabric crypto seam: envelope key material lives in the PG vault
 * (system schema) and the SDK's SecretVaultReader needs a pool for exactly
 * that read — the same substrate crypto every service boot performs. That
 * seam is sanctioned: it writes nothing and reads nothing but key material.
 *
 * Seaweed credentials arrive ENV-ONLY at container provisioning time —
 * a PG-free worker cannot read config_entries by construction.
 */
import pg from "pg";
import {
  NatsClient,
  extJsonStringify,
  SecretVaultReader,
  MessageKeyProvider,
  setMessageKeyProvider,
  MESSAGE_KEY_MATERIAL_REF,
} from "@primebrick/sdk";
import { processScanJob, type ScanJob } from "./scanner.js";
import { clamdPing, clamdVersion } from "./clamd.js";

// The crypto-seam connection: vault key material ONLY. This env var exists
// because the fabric envelope crypto is PG-vault-backed platform-wide; it
// never carries domain authority and no query outside the SDK vault reader
// may ever use it.
const VAULT_DATABASE_URL = process.env.AVSCAN_DATABASE_URL ?? "postgres://primebrick:primebrick_dev@postgres:5432/primebrick";
const NATS_URL = process.env.AVSCAN_NATS_URL ?? "nats://nats:4222";
const CLAMD_SOCKET = process.env.AVSCAN_CLAMD_SOCKET ?? "/run/clamav/clamd.sock";
const MAX_ATTEMPTS = 2; // user-ratified: exactly 2 scan attempts, then terminal error + scan_error quarantine
const CLAMD_BOOT_TIMEOUT_MS = 10 * 60 * 1000; // cold signature DB load can take minutes on first boot
const IDLE_TIMEOUT_MS = Number.parseInt(process.env.AVSCAN_IDLE_TIMEOUT_SECONDS ?? "1800", 10) * 1000;

function log(level: "info" | "warn" | "error", msg: string, meta?: Record<string, unknown>): void {
  const line = extJsonStringify({ level, msg, service: "avscan", ts: new Date().toISOString(), ...meta });
  (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(line);
}

function seaweedEnvConfig(): { endpoint: string; accessKey: string; secretKey: string } {
  const endpoint = process.env.AVSCAN_SEAWEEDFS_S3_ENDPOINT;
  const accessKey = process.env.AVSCAN_SEAWEEDFS_ACCESS_KEY;
  const secretKey = process.env.AVSCAN_SEAWEEDFS_SECRET_KEY;
  if (!endpoint || !accessKey || !secretKey) {
    throw new Error("seaweed env config incomplete — AVSCAN_SEAWEEDFS_S3_ENDPOINT/ACCESS_KEY/SECRET_KEY are provisioning-injected, never read from any database");
  }
  return { endpoint, accessKey, secretKey };
}

async function main(): Promise<void> {
  // --- fabric message-key material (required to OPEN incoming envelopes) ---
  // The pool below serves the SDK vault reader and nothing else — see the
  // purity contract in the module header.
  const pool = new pg.Pool({ connectionString: VAULT_DATABASE_URL, max: 1 });
  const vaultReader = new SecretVaultReader({ pool: pool as never, schema: "system" });
  const messageKeyProvider = new MessageKeyProvider(() => vaultReader.readGenerations(MESSAGE_KEY_MATERIAL_REF));
  await messageKeyProvider.refresh();
  setMessageKeyProvider(messageKeyProvider);
  log("info", "fabric message-key material loaded");

  // env-only seaweed config validated at boot — fail fast, never mid-scan
  seaweedEnvConfig();

  // --- clamd readiness: the daemon shares this container and loads the ----
  // --- signature DB in the background; scans must wait for a real PONG. ---
  const bootDeadline = Date.now() + CLAMD_BOOT_TIMEOUT_MS;
  let engineVersion = "clamav-unknown";
  for (;;) {
    if (await clamdPing(CLAMD_SOCKET)) {
      engineVersion = await clamdVersion(CLAMD_SOCKET);
      break;
    }
    if (Date.now() > bootDeadline) {
      throw new Error(`clamd never became ready within ${CLAMD_BOOT_TIMEOUT_MS}ms — scanner cannot boot`);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  log("info", "clamd ready", { engine: engineVersion });

  // --- nats + durable consumer ---------------------------------------------
  await NatsClient.getConnection(NATS_URL);

  let lastActivity = Date.now();
  const touch = () => {
    lastActivity = Date.now();
  };

  const sub = await NatsClient.jetstreamSubscribe<ScanJob>({
    stream: "AVSCAN",
    durable: "avscan-worker",
    filterSubject: "avscan.scan.requested",
    consumer: {
      batch: 4,
      ackWaitMs: 300000, // worst-case scan of a max-size object must fit inside the redelivery window
      maxDeliver: MAX_ATTEMPTS,
      maxAckPending: 8,
    },
    // Nothing is terminal-by-type: scan failures throw ScanRetryableError
    // for redelivery, infra failures (seaweed, nats) deserve redelivery too,
    // and the attempt budget (maxDeliver = 2) owns the terminal boundary.
    isTerminal: () => false,
    handler: async (job, msg) => {
      touch();
      // SDK naming trap: `info.redeliveryCount` carries m.info.deliveryCount
      // (nats-client.ts:856) — a 1-based delivery count, NOT a 0-based
      // redelivery count. First delivery reads 1. It IS the attempt number.
      const attempt = msg.info.redeliveryCount;
      log("info", "scan job received", { object_version_uuid: job.object_version_uuid, attempt });
      try {
        await processScanJob(
          {
            clamdSocket: CLAMD_SOCKET,
            clamdVersion: engineVersion,
            log: (m, meta) => log("info", m, meta),
            s3Config: async () => seaweedEnvConfig(),
            publishVerdict: async (facts) => {
              await NatsClient.publish("avscan.scan.completed", facts);
            },
            publishAttemptFailure: async (facts) => {
              await NatsClient.publish("avscan.scan.attempt_failed", facts);
            },
          },
          job,
          attempt,
          MAX_ATTEMPTS,
        );
      } finally {
        touch();
      }
    },
  });
  log("info", "avscan up — draining scan queue", { stream: "AVSCAN", durable: "avscan-worker", max_attempts: MAX_ATTEMPTS });

  // --- idle self-shutdown: no activity for the configured window -> exit 0.
  //     The container stops, the RAM is freed, and the next wake restarts
  //     everything. Env-configured constant — config_entries is unreachable
  //     by design in the PG-free world.
  const IDLE_CHECK_MS = 5000;
  const idleTimer = setInterval(() => {
    const idleFor = Date.now() - lastActivity;
    if (idleFor >= IDLE_TIMEOUT_MS) {
      log("info", "idle timeout reached — self-shutdown", { idle_for_ms: idleFor, idle_timeout_ms: IDLE_TIMEOUT_MS });
      clearInterval(idleTimer);
      void sub.close().catch(() => {});
      void pool.end().catch(() => {});
      process.exit(0);
    }
  }, IDLE_CHECK_MS);
  idleTimer.unref();

  const shutdown = async (signal: string) => {
    log("info", "shutdown signal — draining", { signal });
    clearInterval(idleTimer);
    await sub.close().catch(() => {});
    await pool.end().catch(() => {});
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  log("error", "fatal", { error: (err as Error).message, stack: (err as Error).stack });
  process.exit(1);
});
