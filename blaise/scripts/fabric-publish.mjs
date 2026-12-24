/**
 * fabric-publish — governed fabric message publisher for test harnesses.
 *
 * Runs INSIDE a fabric container (docker exec <brick-container> bun
 * /mnt/host/.../fabric-publish.mjs ...) so the message carries genuine
 * sealed-envelope provenance: the same key material the bricks use, read
 * from the vault via the SDK's own wiring path (SecretVaultReader →
 * MessageKeyProvider → setMessageKeyProvider), then published through
 * NatsClient — the governed client surface, never a raw nc.publish.
 *
 * Usage:
 *   bun fabric-publish.mjs <subject> <durable|ephemeral> <payload-json>
 *
 *   durable   → NatsClient.publish          (JetStream — production path for
 *                                            stream-captured work subjects)
 *   ephemeral → NatsClient.publishEphemeralLossy (core NATS — the only honest
 *                                            path for pin.<instance>.* subjects,
 *                                            which escape stream capture BY DESIGN)
 *
 * Env (present in every dev container, injected by dev-stack):
 *   DATABASE_URL — used to read the message-key material from the vault.
 * NATS target is fixed to the infra-net alias: this script exists only for
 * the docker-dev fabric, never for production.
 */
import pg from "pg";
import {
  NatsClient,
  MessageKeyProvider,
  SecretVaultReader,
  MESSAGE_KEY_MATERIAL_REF,
  setMessageKeyProvider,
  systemAuthUser,
  buildNatsAuthHeaders,
  configureInternalClient,
  buildUserAgent,
  detectPackageIdentity,
} from "@primebrick/sdk";

const argv = process.argv.slice(2);
const extraHeaders = {};
const positional = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--header" && argv[i + 1]) {
    const eq = argv[i + 1].indexOf("=");
    extraHeaders[argv[i + 1].slice(0, eq)] = argv[i + 1].slice(eq + 1);
    i++;
  } else positional.push(argv[i]);
}
const [subject, mode, payloadJson, awaitResponse] = positional;
if (!subject || !mode || !payloadJson) {
  console.error("usage: bun fabric-publish.mjs <subject> <durable|ephemeral> <payload-json> [--await-response]");
  process.exit(2);
}
if (mode !== "durable" && mode !== "ephemeral") {
  console.error("mode must be durable|ephemeral");
  process.exit(2);
}

const NATS_URL = process.env.FABRIC_PUBLISH_NATS_URL ?? "nats://primebrick-nats:4222";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
try {
  const vaultReader = new SecretVaultReader({ pool, schema: "system" });
  const provider = new MessageKeyProvider(() => vaultReader.readGenerations(MESSAGE_KEY_MATERIAL_REF));
  await provider.refresh();
  setMessageKeyProvider(provider);
  // Same User-Agent identity stamp the boot configures — fabric messages
  // from a brick always carry it (observability; trust is the seal).
  configureInternalClient(() => ({ "User-Agent": buildUserAgent(detectPackageIdentity()) }));

  await NatsClient.getConnection(NATS_URL);
  const payload = JSON.parse(payloadJson);

  // --await-response: subscribe the service response subject BEFORE publishing,
  // so the observation can never race the outcome. Herald's taken-charge
  // contract publishes the dispatch outcome on `herald.response.<request_id>`
  // — consumption evidence that survives log-level filtering (the brick's
  // reception log is debug-level, invisible in production-shaped containers).
  let responses = null;
  if (awaitResponse === "--await-response") {
    responses = [];
    const responseSub = (await NatsClient.getConnection()).subscribe("herald.response.>", { max: 50 });
    (async () => {
      for await (const m of responseSub) responses.push(m.subject);
    })();
  }

  // Machine-door identity (the ONLY legitimate user-less shape): the
  // synthetic system user, serialized into the sealed envelope — the route's
  // SYSTEM_PROCESS sentinel then opens exactly where declared. This is the
  // same pattern the BE uses for service-initiated sends (welcome emails).
  // The gateway header names all have SDK defaults; the empty mapping falls
  // back to them — the same names the platform config uses unless customized.
  const authHeaders = buildNatsAuthHeaders(systemAuthUser("fabric-pin-spec"), { gateway: { headers: {} } });

  const outHeaders = { ...authHeaders, ...extraHeaders };
  if (mode === "durable") {
    const seq = await NatsClient.publish(subject, payload, outHeaders);
    console.log(`published durable subject=${subject} seq=${seq}`);
  } else {
    await NatsClient.publishEphemeralLossy(subject, payload, outHeaders);
    console.log(`published ephemeral subject=${subject}`);
  }

  if (responses) {
    const want = `herald.response.${payload.request_id}`;
    // Consumption evidence semantics: wait for the FIRST response up to 30s,
    // then SETTLE 8s more still counting — exactly-once is a count assertion,
    // not a presence assertion: duplicates from broken dedupe surface inside
    // the settle window (healthy operation emits exactly one, fast).
    let firstSeenAt = -1;
    for (let i = 0; i < 300; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const count = responses.filter((x) => x === want).length;
      if (count > 0 && firstSeenAt < 0) firstSeenAt = i;
      if (firstSeenAt >= 0 && i - firstSeenAt >= 80) {
        console.log(`response-consumed count=${count} subject=${want}`);
        process.exit(0);
      }
    }
    console.log(`response-absent subject=${want} (no instance consumed within 30s)`);
    process.exit(3);
  }
  // the client keeps sockets open; a governed publisher script's lifecycle
  // ends here — close hard rather than dangling the event loop.
  process.exit(0);
} catch (error) {
  console.error(`publish failed: ${error?.message ?? error}`);
  process.exit(1);
} finally {
  // best-effort — process.exit may preempt; the pool is tiny either way.
  pool.end().catch(() => {});
}
