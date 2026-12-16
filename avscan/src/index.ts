/**
 * avscan — ephemeral L3 ClamAV scan worker (arch-object-storage S4.5).
 *
 * Lifecycle: the container is started by the waker when scan work exists,
 * drains the AVSCAN stream through a durable JetStream consumer, writes
 * verdicts straight into the storage schema, and exits on its own after
 * `avscan_idle_timeout_seconds` without activity — the cost-at-rest of deep
 * scanning is zero by construction (arch-service-tiering Parte G).
 *
 * The NATS wire is envelope-encrypted BY CONSTRUCTION — the fabric message
 * key material lives in the PG vault (system schema), so this service wires
 * the same crypto stack as a full domain service (SecretVaultReader +
 * MessageKeyProvider), just without the microservice scaffold (no HTTP, no
 * entities, no migrations — it owns no tables).
 */
import pg from "pg";
import {
  NatsClient,
  SecretVaultReader,
  MessageKeyProvider,
  setMessageKeyProvider,
  MESSAGE_KEY_MATERIAL_REF,
} from "@primebrick/sdk";
import { ScanStore } from "./store.js";
import { processScanJob, type ScanJob } from "./scanner.js";
import { clamdPing, clamdVersion } from "./clamd.js";

const DATABASE_URL = process.env.AVSCAN_DATABASE_URL ?? "postgres://primebrick:primebrick_dev@postgres:5432/primebrick";
const NATS_URL = process.env.AVSCAN_NATS_URL ?? "nats://nats:4222";
const CLAMD_SOCKET = process.env.AVSCAN_CLAMD_SOCKET ?? "/run/clamav/clamd.sock";
const MAX_ATTEMPTS = 2; // user-ratified: exactly 2 scan attempts, then terminal error + scan_error quarantine
const CLAMD_BOOT_TIMEOUT_MS = 10 * 60 * 1000; // cold signature DB load can take minutes on first boot

function log(level: "info" | "warn" | "error", msg: string, meta?: Record<string, unknown>): void {
  const line = JSON.stringify({ level, msg, service: "avscan", ts: new Date().toISOString(), ...meta });
  (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(line);
}

async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });
  const store = new ScanStore(pool);

  // --- fabric message-key material (required to OPEN incoming envelopes) ---
  const vaultReader = new SecretVaultReader({ pool: pool as never, schema: "system" });
  const messageKeyProvider = new MessageKeyProvider(() => vaultReader.readGenerations(MESSAGE_KEY_MATERIAL_REF));
  await messageKeyProvider.refresh();
  setMessageKeyProvider(messageKeyProvider);
  log("info", "fabric message-key material loaded");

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
    // for redelivery, infra failures (pg, seaweed) deserve redelivery too,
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
            store,
            clamdSocket: CLAMD_SOCKET,
            clamdVersion: engineVersion,
            log: (m, meta) => log("info", m, meta),
            s3Config: async () => {
              // Endpoint env override: config_entries carries the HOST-side
              // address (dev services run on the host) but this worker is
              // containerized even in dev — the in-network alias differs.
              // Credentials stay config_entries-owned in every environment.
              const [configEndpoint, accessKey, secretKey] = await Promise.all([
                store.configValue("seaweedfs_s3_endpoint"),
                store.configValue("seaweedfs_access_key"),
                store.configValue("seaweedfs_secret_key"),
              ]);
              const endpoint = process.env.AVSCAN_SEAWEEDFS_S3_ENDPOINT ?? configEndpoint;
              if (!endpoint || !accessKey || !secretKey) throw new Error("seaweedfs endpoint/credentials missing from config_entries");
              return { endpoint, accessKey, secretKey };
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
  //     everything. Config re-read every tick so dev/spec flips apply live.
  const IDLE_CHECK_MS = 5000;
  const idleTimer = setInterval(async () => {
    try {
      const idleTimeoutMs = (await store.configInt("avscan_idle_timeout_seconds", 1800)) * 1000;
      const idleFor = Date.now() - lastActivity;
      if (idleFor >= idleTimeoutMs) {
        log("info", "idle timeout reached — self-shutdown", { idle_for_ms: idleFor, idle_timeout_ms: idleTimeoutMs });
        clearInterval(idleTimer);
        await sub.close().catch(() => {});
        await pool.end().catch(() => {});
        process.exit(0);
      }
    } catch (err) {
      log("warn", "idle check failed — staying alive", { error: (err as Error).message });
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
