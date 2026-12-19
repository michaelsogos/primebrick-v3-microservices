/**
 * fabric-job-materialize — governed system-job declaration harness for specs.
 *
 * Runs INSIDE a fabric container (same doctrine as fabric-publish.mjs):
 * declares or retracts a system job through the SDK's own client surface
 * (declareSystemJobs/retractSystemJobs → jobs.ctl.triggers.materialize on
 * chancellor) — the governed control-plane door the bricks themselves use,
 * never a SQL insert. Caller-namespace enforcement applies: this harness
 * runs as herald, so keys/targets must live in the herald.* contract.
 *
 * Usage:
 *   bun fabric-job-materialize.mjs declare <key> <event_subject> <target_subject>
 *   bun fabric-job-materialize.mjs retract <key>
 */
import pg from "pg";
import {
  MessageKeyProvider,
  SecretVaultReader,
  MESSAGE_KEY_MATERIAL_REF,
  setMessageKeyProvider,
  declareSystemJobs,
  retractSystemJobs,
  rearmSystemJobs,
  NatsClient,
  configureInternalClient,
  buildUserAgent,
  detectPackageIdentity,
} from "@primebrick/sdk";

const [verb, key, eventSubject, targetSubject] = process.argv.slice(2);
if (!verb || !key || (verb === "declare" && (!eventSubject || !targetSubject))) {
  console.error("usage: bun fabric-job-materialize.mjs declare <key> <event_subject> <target_subject> | retract <key>");
  process.exit(2);
}

const NATS_URL = process.env.FABRIC_PUBLISH_NATS_URL ?? "nats://primebrick-nats:4222";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
try {
  const vaultReader = new SecretVaultReader({ pool, schema: "system" });
  const provider = new MessageKeyProvider(() => vaultReader.readGenerations(MESSAGE_KEY_MATERIAL_REF));
  await provider.refresh();
  setMessageKeyProvider(provider);
  // The materialize control plane derives the caller namespace from the
  // User-Agent transport header (callerServiceCode) — real bricks carry it
  // because createMicroservice() configures the internal client at boot.
  // This harness IS herald (it runs inside herald's artifact tree), so it
  // stamps the same identity shape the boot would.
  configureInternalClient(() => ({ "User-Agent": buildUserAgent(detectPackageIdentity()) }));
  await NatsClient.getConnection(NATS_URL);
  if (verb === "declare") {
    const results = await declareSystemJobs([{
      key,
      name: `pinprobe ${key}`,
      event_subject: eventSubject,
      target_subject: targetSubject,
      run_as: "system",
    }]);
    console.log(`declared ${JSON.stringify(results)}`);
  } else if (verb === "retract") {
    const results = await retractSystemJobs([key]);
    console.log(`retracted ${JSON.stringify(results)}`);
  } else if (verb === "rearm") {
    const results = await rearmSystemJobs([key]);
    console.log(`rearmed ${JSON.stringify(results)}`);
  } else {
    console.error(`unknown verb ${verb}`);
    process.exit(2);
  }
} catch (error) {
  console.error(`materialize failed: ${error?.message ?? error}`);
  process.exit(1);
} finally {
  await pool.end().catch(() => {});
}
process.exit(0);
