/**
 * Backend docs-pack hash announcer (R.52) — the backend never publishes
 * service.register (it IS the registry), so its pack hash cannot travel
 * inside registration frames like every brick's does. This publisher is
 * the backend's voice on the pull-on-change contract: the content hash of
 * `dist/docs-pack/` is computed once per process (the pack is a build
 * artifact, immutable while the process runs) and announced on the 30s
 * repetition cadence — rendezvous by repetition covers restarts of either
 * side, and the frame is a handful of bytes so steady state is free.
 *
 * Honest silence: no pack → no hash → nothing is ever announced, and the
 * AI never even queries a backend that has nothing to serve. The 404-noise
 * class of the poll-based design is impossible by construction.
 */
import { NatsClient, SERVICE_SUBJECTS, computeDocsPackHash, getInstanceId, logger, setProcessInterval } from "@primebrick/sdk";

export async function startDocsPackAnnounce(): Promise<void> {
  // Fleet-only voice (Batch G, user-ratified 2027-01-02): the announce frame
  // carries no instance identity, so a lane backend is indistinguishable
  // downstream — and six lane lancelots announcing divergent hashes made
  // nimue's hash gate oscillate forever (measured: 13 re-ingestions in 3
  // minutes). The discrimination must therefore happen AT THE SOURCE, by
  // the platform's own lane grammar (`<brick>-<slug>` — the same one the
  // gateway's lane coherence uses): a lane-shaped instance stays silent,
  // the fleet-shaped one (bare `lancelot`, container hashes, bare-host
  // executions) speaks for the merged platform's documentation.
  if (getInstanceId().startsWith("lancelot-")) {
    logger.info("Lane-shaped backend instance — docs-pack announcements suppressed (fleet-only ingestion, Batch G)", { tags: ["docs-pack"] });
    return;
  }
  const hash = await computeDocsPackHash(`${process.cwd()}/dist/docs-pack`);
  if (!hash) {
    logger.info("No docs pack built — the backend announces nothing (pull-on-change: undeclared packs are never queried)", { tags: ["docs-pack"] });
    return;
  }
  const announce = () => {
    void NatsClient.publishEphemeralLossy(SERVICE_SUBJECTS.DOCS_PACK_ANNOUNCE, {
      code: "backend",
      docs_pack_hash: hash,
    });
  };
  announce();
  setProcessInterval("docs-pack-announce", 30_000, announce);
  logger.done("Docs-pack hash announcer live — 30s cadence", { tags: ["docs-pack"] });
}
