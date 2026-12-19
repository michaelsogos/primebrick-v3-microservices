/**
 * stream-probe — JetStream stream census harness for the nimue rename spec.
 * Runs INSIDE a fabric container. Prints JSON:
 *   { ai_stream_present, nimue_stream_present, nimue_subjects }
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
  let aiPresent = false;
  let nimuePresent = false;
  let nimueSubjects = [];
  for await (const s of jsm.streams.list()) {
    if (s.config.name === "AI") aiPresent = true;
    if (s.config.name === "NIMUE") {
      nimuePresent = true;
      nimueSubjects = s.config.subjects ?? [];
    }
  }
  console.log(JSON.stringify({ ai_stream_present: aiPresent, nimue_stream_present: nimuePresent, nimue_subjects: nimueSubjects }));
} finally {
  await nc.close();
}
