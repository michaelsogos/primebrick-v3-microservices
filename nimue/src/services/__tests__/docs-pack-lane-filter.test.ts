/**
 * Docs-pack lane filter — the fleet-only ingestion contract (Batch G, ratified
 * by the user 2027-01-02: option B — "solo la flotta scrive, le lane sono rumore
 * ignorato").
 *
 * End-user result under test: the knowledge base carries the MERGED platform's
 * documentation — never work-in-progress docs of a development lane. Lane-born
 * brick instances (instance-id `<code>-<slug>`, machinery naming) are noise for
 * the KB by construction: their registration frames never trigger a pull, and
 * their unregistration never wipes the fleet-converged corpus. Fleet instances
 * (bare brick name), bare-host executions and legacy frames without any
 * identity keep the pre-existing behavior.
 *
 * Identity sources: register frames carry `instance_id`; unregister frames do
 * NOT (measured in the sdk contract — ServiceUnregisterPayload has no
 * instance_id) so the speaking host of `base_url` is the fallback — in the
 * governed fleet the two are the same value (measured in service_registry).
 *
 * Measured root cause this contract kills: 4 concurrent bedivere instances
 * (fleet + compliance/iam/security lanes) re-registering every 30s with
 * divergent pack content oscillated the KB — mutual stale-deletion and
 * perpetual re-embedding — saturating CPU/RAM until the container died.
 */
import { describe, it, expect } from "vitest";
import { isLaneFrame } from "../docs-pack-lane-filter.js";

describe("isLaneFrame — register frames (instance_id present)", () => {
  it("a fleet frame (instance-id exactly the service code) is NOT lane noise — it feeds the KB", () => {
    expect(isLaneFrame("bedivere", { instance_id: "bedivere" })).toBe(false);
  });

  it("a lane frame (`<code>-<slug>`) IS lane noise — it never feeds the KB", () => {
    expect(isLaneFrame("bedivere", { instance_id: "bedivere-compliance" })).toBe(true);
    expect(isLaneFrame("bedivere", { instance_id: "bedivere-iam" })).toBe(true);
    expect(isLaneFrame("bedivere", { instance_id: "bedivere-security" })).toBe(true);
  });

  it("a bare-host boot (`micha-pc-a1b2c3`) is NOT lane noise — it does not carry the brick's lane prefix", () => {
    expect(isLaneFrame("bedivere", { instance_id: "micha-pc-a1b2c3" })).toBe(false);
  });

  it("a container-hash instance id (docker default hex) is NOT lane noise", () => {
    expect(isLaneFrame("bedivere", { instance_id: "1519c3c1abe1" })).toBe(false);
  });

  it("a dash-bearing brick code filters by the FULL code prefix — `rs-boilerplate-rs` is a lane of `rs-boilerplate`", () => {
    expect(isLaneFrame("rs-boilerplate", { instance_id: "rs-boilerplate-rs" })).toBe(true);
    expect(isLaneFrame("rs-boilerplate", { instance_id: "rs-boilerplate" })).toBe(false);
  });

  it("the filter keys on the frame's own code — `crm-compliance` read under a herald frame is not noise (foreign identity)", () => {
    expect(isLaneFrame("herald", { instance_id: "crm-compliance" })).toBe(false);
  });
});

describe("isLaneFrame — unregister frames (no instance_id, base_url fallback)", () => {
  it("a lane unregister (`http://bedivere-compliance:3011`) IS lane noise — it must never wipe the fleet corpus", () => {
    expect(isLaneFrame("bedivere", { base_url: "http://bedivere-compliance:3011" })).toBe(true);
  });

  it("a fleet unregister (`http://bedivere:3011`) is NOT lane noise — the fleet lifecycle is honored", () => {
    expect(isLaneFrame("bedivere", { base_url: "http://bedivere:3011" })).toBe(false);
  });

  it("instance_id wins over base_url when both exist — register semantics stays primary", () => {
    expect(isLaneFrame("bedivere", { instance_id: "bedivere-compliance", base_url: "http://bedivere:3011" })).toBe(true);
  });

  it("a frame with NO identity at all cannot be proven lane — accepted (pre-grammar legacy behavior)", () => {
    expect(isLaneFrame("bedivere", {})).toBe(false);
  });

  it("a malformed base_url degrades to no-identity — accepted, never a crash", () => {
    expect(isLaneFrame("bedivere", { base_url: "not-a-url" })).toBe(false);
  });
});
