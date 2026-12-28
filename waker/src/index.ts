/**
 * primebrick-waker — infra-transversal lifecycle adapter (arch-service-tiering
 * Parte G, ratified 2026-12-14; first consumer: avscan, S4.5).
 *
 * The ONLY docker.sock holder in the platform. It exposes exactly one
 * capability: start a stopped container from a hardcoded allowlist. It cannot
 * create containers, cannot exec, cannot stop or remove, cannot pull — even
 * fully compromised, the worst it can do is start an already-existing
 * primebrick container. The ACL is the implementation, not a policy layer.
 *
 * Wire: NATS core subject `system.wake.<token>` (fire-and-forget by design —
 * the publisher never waits). Token `avscan` maps to container
 * `primebrick-avscan`. Unknown tokens are logged and dropped.
 *
 * Config is env-only by design: the waker is substrate-infra (it stands with
 * NATS/PG/SeaweedFS, not with domain services) and must boot without the
 * platform config plane — it is part of what brings the platform up.
 */

import { connect, type NatsConnection, type Subscription } from "@nats-io/transport-node";
import { connect as netConnect, type Socket } from "node:net";

const NATS_URL = process.env.WAKER_NATS_URL ?? "nats://primebrick-nats:4222";
const DOCKER_SOCKET = process.env.WAKER_DOCKER_SOCKET ?? "/var/run/docker.sock";
const DOCKER_API_VERSION = "v1.43";

/** Hardcoded wake allowlist — token → exact container name. New entries are
 *  code changes, reviewed like every other security boundary. */
const WAKE_ALLOWLIST: Readonly<Record<string, string>> = {
  // plain fleet naming (prime-infra reshape 2026-12-28 — compose declares
  // container_name: avscan): the legacy primebrick- prefix survives only in
  // IMAGE names. Misaligned once measured live: every wake errored
  // "docker start failed" and the scan pipeline silently died at idle.
  avscan: "avscan",
};

function log(level: "info" | "warn" | "error", msg: string, meta?: Record<string, unknown>): void {
  const line = JSON.stringify({ level, msg, service: "waker", ts: new Date().toISOString(), ...meta });
  (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(line);
}

/** Minimal Docker Engine API call over the unix socket — raw HTTP/1.1, zero
 *  dependencies. Returns the status code; body is drained and discarded. */
function dockerApi(method: "GET" | "POST", path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const socket: Socket = netConnect({ path: DOCKER_SOCKET }, () => {
      socket.write(
        `${method} /${DOCKER_API_VERSION}${path} HTTP/1.1\r\n` +
          `Host: docker\r\n` +
          `Connection: close\r\n` +
          `Content-Length: 0\r\n` +
          `\r\n`,
      );
    });
    const chunks: Buffer[] = [];
    socket.on("data", (chunk) => chunks.push(chunk));
    socket.on("error", reject);
    socket.on("end", () => {
      const raw = Buffer.concat(chunks).toString("latin1");
      const statusLine = raw.split("\r\n", 1)[0] ?? "";
      const status = Number(statusLine.split(" ")[1] ?? 0);
      const body = raw.slice(raw.indexOf("\r\n\r\n") + 4);
      resolve({ status, body });
    });
    socket.setTimeout(10000, () => {
      socket.destroy();
      reject(new Error("docker api timeout"));
    });
  });
}

/** Idempotent container start: 204 = started now, 304 = already running —
 *  both are success by design (concurrent wakes are the norm, not a race to
 *  fear). Everything else is an honest error in the log. */
async function wakeContainer(token: string): Promise<void> {
  const container = WAKE_ALLOWLIST[token];
  if (!container) {
    log("warn", "wake requested for unknown token — dropped", { token });
    return;
  }
  try {
    const res = await dockerApi("POST", `/containers/${encodeURIComponent(container)}/start`);
    if (res.status === 204) {
      log("info", "container started", { token, container });
    } else if (res.status === 304) {
      log("info", "container already running — wake is a no-op", { token, container });
    } else {
      log("error", "docker start failed", { token, container, status: res.status, body: res.body.slice(0, 300) });
    }
  } catch (err) {
    log("error", "docker api unreachable", { token, container, error: (err as Error).message });
  }
}

async function main(): Promise<void> {
  let nc: NatsConnection | null = null;
  let sub: Subscription | null = null;
  let closed = false;

  const shutdown = async () => {
    if (closed) return;
    closed = true;
    log("info", "shutdown requested — draining");
    try {
      sub?.unsubscribe();
      await nc?.close();
    } catch {
      // best-effort drain — exit regardless
    }
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  // NATS connect with patient retry — the waker is substrate and may boot
  // before the bus is ready. It must never crash-loop for a slow NATS.
  for (let attempt = 1; ; attempt++) {
    try {
      nc = await connect({ servers: NATS_URL, timeout: 5000 });
      break;
    } catch (err) {
      const wait = Math.min(1000 * attempt, 15000);
      log("warn", "nats connect failed — retrying", { attempt, wait_ms: wait, error: (err as Error).message });
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  log("info", "waker up — listening", { subject: "system.wake.*", allowlist: Object.keys(WAKE_ALLOWLIST) });

  sub = nc.subscribe("system.wake.*");
  for await (const msg of sub) {
    if (closed) break;
    const token = msg.subject.slice("system.wake.".length);
    // `.slice` on the exact prefix — the subscription filter guarantees the
    // shape; a token containing further dots is not an allowlist key anyway.
    void wakeContainer(token);
  }
}

main().catch((err) => {
  log("error", "fatal", { error: (err as Error).message });
  process.exit(1);
});
