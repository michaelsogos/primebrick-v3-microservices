/**
 * Docs-pack lane filter — fleet-only ingestion (Batch G, user-ratified
 * 2027-01-02: option B — "solo la flotta scrive nella knowledge base, le
 * lane sono rumore ignorato").
 *
 * The knowledge base is the MERGED platform's truth: lane work-in-progress
 * has no title to enter it. Lane-born brick instances are noise by
 * construction — their registration frames never trigger a pull and their
 * unregistration never wipes the fleet-converged corpus.
 *
 * The discrimination grammar is the platform's own lane-naming convention
 * (MACHINERY.md:51,62 — the same one the gateway's lane-coherence
 * enforcement uses): governed lane containers are named `<brick>-<slug>`
 * (`bedivere-compliance`, `lancelot-iam`); fleet containers carry the bare
 * brick name; composite brick codes like `rs-boilerplate` are absorbed by
 * the FULL-code prefix test.
 *
 * Identity sources differ per frame: register frames carry `instance_id`;
 * unregister frames do NOT (ServiceUnregisterPayload has no instance_id —
 * measured in the sdk contract), so the speaking host of `base_url` is the
 * fallback. In the governed fleet the two are the same value (measured in
 * service_registry: instance_id ≡ base_url host).
 *
 * Frames with no identity at all predate the grammar — they cannot be
 * proven lane, so they keep the pre-existing behavior (accepted, never a
 * crash): the filter is a strict improvement, never a regression.
 */

export interface LaneFrameIdentity {
  instance_id?: string;
  base_url?: string;
}

function hostOf(baseUrl: string | undefined): string {
  if (typeof baseUrl !== "string" || baseUrl.length === 0) return "";
  try {
    return new URL(baseUrl).hostname;
  } catch {
    return "";
  }
}

/**
 * true when the frame is PROVEN lane-born — the instance identity carries
 * the `<code>-<slug>` shape. Everything else (fleet, bare-host, container
 * hashes, identity-less legacy frames) is NOT lane noise for this filter.
 */
export function isLaneFrame(code: string, frame: LaneFrameIdentity): boolean {
  const identity = frame.instance_id ?? hostOf(frame.base_url);
  if (!identity) return false;
  return identity.startsWith(`${code}-`);
}
