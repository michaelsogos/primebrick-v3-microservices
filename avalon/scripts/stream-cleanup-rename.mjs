/**
 * stream-cleanup-rename — one-shot rename execution cleanup: deletes the
 * orphaned pre-rename NATS objects (the STORAGE system stream with its
 * storage.* job subjects, and the storage-scan-* durable consumers on the
 * AVSCAN workqueue stream — workqueue forbids filter overlap, so the
 * renamed avalon-scan-* consumers cannot even create while these live).
 * Idempotent — safe to re-run.
 */
import { createRequire } from "node:module";
const sdkRequire = createRequire(import.meta.resolve("@primebrick/sdk"));
const { connect } = sdkRequire("@nats-io/transport-node");
const { jetstreamManager } = sdkRequire("@nats-io/jetstream");

const nc = await connect({ servers: "nats://primebrick-nats:4222" });
try {
  const jsm = await jetstreamManager(nc);
  const report = { consumers_deleted: [], stream_deleted: false };
  for (const name of ["storage-scan-verdicts", "storage-scan-attempt-evidence"]) {
    try {
      await jsm.consumers.delete("AVSCAN", name);
      report.consumers_deleted.push(name);
    } catch {
      /* absent — idempotent */
    }
  }
  try {
    await jsm.streams.delete("STORAGE");
    report.stream_deleted = true;
  } catch {
    /* absent — idempotent */
  }
  console.log(JSON.stringify(report));
} finally {
  await nc.close();
}
