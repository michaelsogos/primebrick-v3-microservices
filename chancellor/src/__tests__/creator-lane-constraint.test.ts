/**
 * Wire gate for the creator lane constraint — `assertCreatorLaneConstraint`.
 *
 * The end-user contract being encoded (WP-C / B5 ratified): a machine can
 * never create a job that fires carrying a human identity. `author` and
 * `originator` capture a human identity at dispatch time — assigning them
 * requires a resolvable human creator, and machine actors (the materialize
 * lane, svc writes under `system:*` sessions) may only assign `system`.
 *
 * The constraint binds the ACT OF ASSIGNING the lane: writes that don't
 * carry `run_as` at all (suspension restore, lifecycle maintenance on
 * human-created rows) pass through — the machine maintains but never
 * impersonates.
 *
 * The live-world invariant (zero machine-made human-lane triggers in the
 * census) is pinned by the end-user spec (workspace wpc-retention-trigger
 * W6); these tests pin the gate itself.
 */
import { describe, expect, it } from "vitest";
import { assertCreatorLaneConstraint } from "../modules/jobs/jobs.service.js";

describe("assertCreatorLaneConstraint — machine creators never assign human lanes", () => {
  it("rejects run_as author — the machine would impersonate the trigger author at fire", () => {
    expect(() => assertCreatorLaneConstraint({ run_as: "author", target_subject: "x.y" })).toThrow(
      /requires a resolvable human creator/,
    );
  });

  it("rejects run_as originator — the machine would impersonate the event originator at fire", () => {
    expect(() => assertCreatorLaneConstraint({ run_as: "originator", target_subject: "x.y" })).toThrow(
      /requires a resolvable human creator/,
    );
  });

  it("the error names the lane — the caller must understand what to change", () => {
    expect(() => assertCreatorLaneConstraint({ run_as: "author" })).toThrow(/author/);
  });

  it("accepts run_as system — the only lane a machine may assign", () => {
    expect(() => assertCreatorLaneConstraint({ run_as: "system", target_subject: "x.y" })).not.toThrow();
  });

  it("passes writes that don't carry run_as — maintenance on human-created rows stays free", () => {
    expect(() => assertCreatorLaneConstraint({ suspended_at: null })).not.toThrow();
    expect(() => assertCreatorLaneConstraint({ name: "renamed" })).not.toThrow();
    expect(() => assertCreatorLaneConstraint({})).not.toThrow();
  });
});
