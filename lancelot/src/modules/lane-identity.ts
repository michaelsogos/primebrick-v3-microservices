import { getInstanceId } from "@primebrick/sdk";

/**
 * Lane coherence (prime-hosting-edge ratified design): when the gateway is
 * itself a lane-born instance, unpinned traffic prefers the online replicas
 * carrying the SAME lane suffix — the browser of a lane must never
 * round-robin into the fleet's older code. Zero configuration: the identity
 * speaks, exactly like every brick.
 *
 * The instance-id grammar is `<brick>-<slug>` for lane instances (cmdLane
 * passes --hostname by construction) and the bare brick/host name for fleet
 * ones — the lane suffix is whatever follows the FIRST dash. Brick codes
 * never contain dashes (fleet naming measured across the mesh), so the
 * split is unambiguous. A bare-host boot carries a random hex suffix
 * (`host-a1b2c3d4`) — it extracts a spurious "lane" that matches nothing,
 * degrading to the full pool: exact pre-feature behavior by construction.
 *
 * Matching uses the instance-id TAIL (`endsWith('-<slug>')`): fleet replicas
 * carry bare names without dashes, so no fleet instance can ever false-match
 * a lane suffix.
 *
 * ONE home for the derivation — proxy-service (/svc pool selection) and
 * module-discovery (declaration pick) must never drift apart: lane coherence
 * is a whole-gateway property, not a per-path feature.
 */
export function ownLaneSuffix(): string | null {
  const id = getInstanceId();
  const dash = id.indexOf("-");
  return dash > 0 ? id.slice(dash + 1) : null;
}
