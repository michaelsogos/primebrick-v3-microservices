/**
 * stream-probe — JetStream stream census harness for the avalon rename spec.
 * Runs INSIDE a fabric container. Prints JSON:
 *   { storage_stream_present, avalon_stream_present, avalon_subjects }
 */
import { createRequire } from "node:module";
// @nats-io packages are SDK dependencies — resolve through the SDK root
// (pnpm never hoists transitives; import.meta.resolve because the exports
// map carries no CJS "require" condition — ESM resolution is the working one).
const sdkRequire = createRequire(import.meta.resolve("@primebrick/sdk"));
const { connect } = sdkRequire("@nats-io/transport-node");
const { jetstreamManager } = sdkRequire("@nats-io/jetstream");

const nc = await connect({ servers: process.env.STREAM_PROBE_NATS_URL ?? "nats://primebrick-nats:4222" });
try {
  const jsm = await jetstreamManager(nc);
  let storagePresent = false;
  let avalonPresent = false;
  let avalonSubjects = [];
  for await (const s of jsm.streams.list()) {
    if (s.config.name === "STORAGE") storagePresent = true;
    if (s.config.name === "AVALON") {
      avalonPresent = true;
      avalonSubjects = s.config.subjects ?? [];
    }
  }
  console.log(JSON.stringify({ storage_stream_present: storagePresent, avalon_stream_present: avalonPresent, avalon_subjects: avalonSubjects }));
} finally {
  await nc.close();
}
