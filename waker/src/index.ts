/**
 * primebrick-waker — infra-transversal lifecycle adapter (arch-service-tiering
 * Parte G, ratified 2026-12-14; first consumer: avscan, S4.5).
 *
 * The ONLY docker.sock holder in the platform. It exposes exactly two
 * capabilities: start a stopped container from a hardcoded allowlist, and —
 * user re-ratification 2026-12-30 ("OPZIONE B", supersedes the original
 * never-create letter) — CREATE the container when it is missing entirely,
 * exclusively from a byte-hardcoded spec fixed in this source file. No
 * input-derived byte ever enters the spec: the NATS token selects WHICH
 * hardcoded spec applies, never its content. It cannot exec, cannot stop or
 * remove, cannot pull, cannot create anything outside the hardcoded set —
 * even fully compromised, the worst it can do is start or recreate an
 * already-known primebrick container in its exact reviewed shape. The ACL
 * is the implementation, not a policy layer.
 *
 * Why create-on-wake exists: avscan is stopped-but-existing by design for
 * most of its life (ephemeral drain-and-exit), which makes it prune-bait —
 * any `docker container/system prune` removes it silently, and every scan
 * then strands in pending forever because a waker that can only start what
 * exists has nothing to start. Measured live 2026-12-30: 495 object
 * versions backlogged after a silent mid-life removal. Healing at the wake
 * moment is the demand-exact fix: creation happens when scan work exists.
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
 *  dependencies. `payload` is the JSON body for create-style POSTs. */
function dockerApi(method: "GET" | "POST", path: string, payload?: unknown): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const bodyBytes = payload === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(payload), "utf8");
    const socket: Socket = netConnect({ path: DOCKER_SOCKET }, () => {
      socket.write(
        `${method} /${DOCKER_API_VERSION}${path} HTTP/1.1\r\n` +
          `Host: docker\r\n` +
          `Connection: close\r\n` +
          `Content-Type: application/json\r\n` +
          `Content-Length: ${bodyBytes.length}\r\n` +
          `\r\n`,
      );
      if (bodyBytes.length > 0) socket.write(bodyBytes);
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

/**
 * Byte-hardcoded create specs (OPZIONE B, user-ratified 2026-12-30) — one
 * entry per allowlisted token. STRUCTURE is fixed here byte-per-byte; the
 * only runtime values are the AVSCAN_* environment entries, read from the
 * waker's OWN env (operator-controlled boot config — the compose file
 * carries them next to avscan's own so both drift or neither does, and the
 * secrets never duplicate into source).
 *
 * The compose labels are byte-copied from what `docker compose` stamps on
 * the real service (project prime-infra, config-hash of the current compose
 * service definition): a waker-created container is ADOPTED by compose as
 * its own — `docker compose ps` sees it, and the boot-time reconcile
 * (`docker compose up`, provision-avscan.mjs) never conflicts on the name.
 * If the compose service definition drifts later, the config-hash stops
 * matching and the next compose up recreates the container — convergence is
 * correct in both directions, never a stale silent fork.
 */
const AVSCAN_ENV_KEYS = [
  "AVSCAN_DATABASE_URL",
  "AVSCAN_NATS_URL",
  "AVSCAN_SEAWEEDFS_S3_ENDPOINT",
  "AVSCAN_SEAWEEDFS_ACCESS_KEY",
  "AVSCAN_SEAWEEDFS_SECRET_KEY",
] as const;

function avscanCreateSpec(): { spec?: Record<string, unknown>; missingEnv?: string[] } {
  const missing = AVSCAN_ENV_KEYS.filter((k) => !process.env[k]);
  if (missing.length > 0) return { missingEnv: missing };
  return {
    spec: {
      Image: "primebrick-avscan:dev",
      Env: AVSCAN_ENV_KEYS.map((k) => `${k}=${process.env[k]}`),
      Labels: {
        "com.docker.compose.config-hash": "f5c71332960316577718beb27d8b34c50b013ebaa9a791dc173f5cba4afc747c",
        "com.docker.compose.container-number": "1",
        "com.docker.compose.depends_on": "",
        "com.docker.compose.image": "sha256:1d73ad4269f76d9c3dd4b9a09781897b389244c4e06eca63c0e853a42f70a325",
        "com.docker.compose.oneoff": "False",
        "com.docker.compose.project": "prime-infra",
        "com.docker.compose.project.config_files": "D:\\git\\primebrick\\primebrick-workspace\\infra\\docker-compose.postgres.yml",
        "com.docker.compose.project.working_dir": "D:\\git\\primebrick\\primebrick-workspace\\infra",
        "com.docker.compose.service": "avscan",
        "com.docker.compose.version": "5.8.1",
      },
      HostConfig: {
        Binds: ["primebrick-clamav-db:/var/lib/clamav:rw"],
        RestartPolicy: { Name: "no", MaximumRetryCount: 0 },
        NetworkMode: "primebrick-infra-net",
      },
      NetworkingConfig: {
        EndpointsConfig: {
          "primebrick-infra-net": { Aliases: ["avscan", "primebrick-avscan"] },
        },
      },
    },
  };
}

const CREATE_SPECS: Readonly<Record<string, () => { spec?: Record<string, unknown>; missingEnv?: string[] }>> = {
  avscan: avscanCreateSpec,
};

/** Ensure-then-start: probe existence, create from the byte-hardcoded spec
 *  when missing (404), then start. 204 = started now, 304 = already running —
 *  both are success by design (concurrent wakes are the norm, not a race to
 *  fear). Everything else is an honest error in the log. A failed create
 *  leaves the scan job persisted in JetStream: the next wake re-enters here,
 *  so the healing retry is demand-driven, never a hot loop. */
async function wakeContainer(token: string): Promise<void> {
  const container = WAKE_ALLOWLIST[token];
  if (!container) {
    log("warn", "wake requested for unknown token — dropped", { token });
    return;
  }
  try {
    const probe = await dockerApi("GET", `/containers/${encodeURIComponent(container)}/json`);
    if (probe.status === 404) {
      const build = CREATE_SPECS[token]?.();
      if (!build?.spec) {
        log("error", "container missing and create spec incomplete — healing refused", {
          token,
          container,
          missing_env: build?.missingEnv ?? [],
        });
        return;
      }
      const create = await dockerApi("POST", `/containers/create?name=${encodeURIComponent(container)}`, build.spec);
      if (create.status !== 201) {
        log("error", "docker create failed — scan work stays stranded until the next wake", {
          token,
          container,
          status: create.status,
          body: create.body.slice(0, 300),
        });
        return;
      }
      log("info", "container recreated from hardcoded spec — self-heal after mid-life removal", { token, container });
    } else if (probe.status !== 200) {
      log("error", "docker probe failed", { token, container, status: probe.status, body: probe.body.slice(0, 300) });
      return;
    }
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
