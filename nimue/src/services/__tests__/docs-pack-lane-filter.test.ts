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
 * (bare brick name), bare-host executions and legacy frames without instance-id
 * keep the pre-existing behavior.
 *
 * Measured root cause this contract kills: 4 concurrent bedivere instances
 * (fleet + compliance/iam/security lanes) re-registering every 30s with
 * divergent pack content oscillated the KB — mutual stale-deletion and
 * perpetual re-embedding — saturating CPU/RAM until the container died.
 */
import { describe, it, expect } from "vitest";
import { isLaneInstanceFrame } from "../docs-pack-lane-filter.js";

describe("isLaneInstanceFrame", () => {
  it("a fleet frame (instance-id exactly the service code) is NOT lane noise — it feeds the KB", () => {
    expect(isLaneInstanceFrame("bedivere", "bedivere")).toBe(false);
  });

  it("a lane frame (`<code>-<slug>`) IS lane noise — it never feeds the KB", () => {
    expect(isLaneInstanceFrame("bedivere", "bedivere-compliance")).toBe(true);
    expect(isLaneInstanceFrame("bedivere", "bedivere-iam")).toBe(true);
    expect(isLaneInstanceFrame("bedivere", "bedivere-security")).toBe(true);
  });

  it("a bare-host boot (`micha-pc-a1b2c3`) is NOT lane noise — it does not carry the brick's lane prefix", () => {
    expect(isLaneInstanceFrame("bedivere", "micha-pc-a1b2c3")).toBe(false);
  });

  it("a container-hash instance id (docker default hex) is NOT lane noise", () => {
    expect(isLaneInstanceFrame("bedivere", "1519c3c1abe1")).toBe(false);
  });

  it("a legacy frame WITHOUT instance-id cannot be proven lane — accepted (pre-grammar behavior)", () => {
    expect(isLaneInstanceFrame("bedivere", undefined)).toBe(false);
  });

  it("a dash-bearing brick code filters by the FULL code prefix — `rs-boilerplate-rs` is a lane of `rs-boilerplate`", () => {
    expect(isLaneInstanceFrame("rs-boilerplate", "rs-boilerplate-rs")).toBe(true);
    expect(isLaneInstanceFrame("rs-boilerplate", "rs-boilerplate")).toBe(false);
  });

  it("a DIFFERENT brick's lane instance is not misread — `crm-compliance` is not a lane of `crm-security`...", () => {
    // ...it IS a lane of crm though: the test keys on the frame's own code
    expect(isLaneInstanceFrame("crm", "crm-compliance")).toBe(true);
    expect(isLaneInstanceFrame("herald", "crm-compliance")).toBe(false);
  });
});
