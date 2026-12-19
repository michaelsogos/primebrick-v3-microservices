/**
 * Wire gate for `job_trigger` lane coherence — `assertLaneCoherence`.
 *
 * The end-user contract being encoded (TOC-6d / D12): a trigger whose
 * execution lane can NEVER satisfy its target is a dead-on-arrival write —
 * today it surfaces only after 5 guaranteed-wasted executions as an
 * identity/config suspension. The write itself must be refused, honestly:
 *
 * IC-1 — `run_as: system` × user-required callable: the default verify
 * chain (`verifyNatsMessage` → `verifyAuthGatewayResolved`) throws
 * AUTH_USER_CONTEXT_MISSING unconditionally when no user identity rides the
 * dispatch, and the system lane carries none by construction (the engine's
 * own words: "system → no user context at all"). A callable declaring
 * `permissions` rides the default chain (permissions are mandatory unless
 * custom verify replaces it) — non-empty permissions in the census row IS
 * the user-required signal.
 *
 * NOTE — IC-2 (originator × no event source) is NOT validated here:
 `jobTriggerShapeIssues` already enforces it in the closed shape contract, on
 both surfaces (one rule, zero drift). What remains for IC-2 is the FORM-side
 editorial prevention (depends_on) — a different slice.

 `author` is never statically rejected: its degradation (author leaves,
 * is suspended) is dynamic — the failure budget owns it by design.
 */
import "reflect-metadata";
import { describe, expect, it, vi } from "vitest";
import { dalPgMock } from "./mock-dal.js";

vi.mock("@primebrick/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@primebrick/sdk")>()),
  NatsClient: { jetstreamPublish: vi.fn(async () => {}) },
  makeMarkerAuditPort: () => ({}),
  logger: { done: () => {}, warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock("@primebrick/dal-pg", async (importOriginal) =>
  dalPgMock({ entityService: () => ({}), tableAuditPort: () => ({}) }, importOriginal),
);

/** Census fixtures — the two lane shapes the catalog must distinguish:
 *  USER-REQUIRED rides the default verify chain (permissions non-empty);
 *  SYSTEM-FRIENDLY opts out via custom verify (permissions empty). */
const PERMISSIONS = new Map<string, readonly string[]>([
  ["emailsender.send", ["EMAIL_SEND_SINGLE"]],
  ["crm.emit_fake_event", ["CUSTOMER_CREATE_SINGLE"]],
  ["chancellor.sequence_revive", []],
  ["chancellor.partition_maintenance", []],
]);

vi.mock("../services/callable-catalog.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../services/callable-catalog.js")>();
  return {
    ...orig,
    callableSubjectKnown: async (subject: string) => PERMISSIONS.has(subject),
    callablePermissions: async (subject: string) => PERMISSIONS.get(subject),
  };
});

const { assertLaneCoherence } = await import("../modules/jobs/jobs.service.js");

describe("assertLaneCoherence — IC-1: run_as system × user-required callable", () => {
  it("rejects system → permission-bearing callable (deterministic AUTH_USER_CONTEXT_MISSING at fire)", async () => {
    await expect(
      assertLaneCoherence({ run_as: "system", target_subject: "emailsender.send" }),
    ).rejects.toThrow(/requires a user context/);
  });

  it("the error names the target and the lane — the user must understand what to change", async () => {
    await expect(
      assertLaneCoherence({ run_as: "system", target_subject: "crm.emit_fake_event" }),
    ).rejects.toThrow(/crm\.emit_fake_event/);
  });

  it("accepts system → system-lane-friendly callable (empty permissions — custom verify)", async () => {
    await expect(
      assertLaneCoherence({ run_as: "system", target_subject: "chancellor.sequence_revive" }),
    ).resolves.toBeUndefined();
  });

  it("accepts author → permission-bearing callable (user lanes CAN satisfy the chain)", async () => {
    await expect(
      assertLaneCoherence({ run_as: "author", target_subject: "emailsender.send" }),
    ).resolves.toBeUndefined();
  });

  it("accepts originator → permission-bearing callable when an event source exists", async () => {
    await expect(
      assertLaneCoherence({
        run_as: "originator",
        target_subject: "emailsender.send",
        event_subject: "events.crm.customer.on.changed",
      }),
    ).resolves.toBeUndefined();
  });

  it("skips when the write carries neither run_as nor target (partial patch — column errors own presence)", async () => {
    await expect(assertLaneCoherence({})).resolves.toBeUndefined();
  });

  it("skips when the target is absent from the census (assertCallableTarget owns that rejection)", async () => {
    await expect(
      assertLaneCoherence({ run_as: "system", target_subject: "ghost.nobody" }),
    ).resolves.toBeUndefined();
  });
});

describe("assertLaneCoherence — PATCH merge semantics (the write path validates the MERGED row)", () => {
  it("rejects a patch flipping the target to user-required while system stays", async () => {
    await expect(
      assertLaneCoherence({ target_subject: "emailsender.send" }, async () => ({
        run_as: "system",
        target_subject: "chancellor.sequence_revive",
        schedule_spec: "@every 1d",
      })),
    ).rejects.toThrow(/requires a user context/);
  });
});
