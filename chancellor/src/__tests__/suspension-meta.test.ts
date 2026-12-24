/**
 * suspension-meta — the served-meta surface of the failure-budget suspension
 * (TIC-6 freeze). End-user contract under test:
 *
 *   visibility  → a suspended trigger/schedule is visibly distinguishable in
 *                 the admin lists through the SAME badge machinery every
 *                 other state uses — never raw codes, never hidden columns.
 *   census      → the job_schedule status badge censuses `suspended` so the
 *                 autowired filter renders it; the job_run error_code badge
 *                 censuses every verbatim-recorded code (GAP-1 + crypto) —
 *                 a recorded value must never render as an unmapped raw key.
 *   ownership   → the trigger suspension columns surface read-only: visible
 *                 in list/detail, NEVER editable in the form (system-owned
 *                 by doctrine — the wire already rejects them, the meta must
 *                 not offer what the wire would refuse).
 */
import { describe, expect, it } from "vitest";
import { jobTriggerMeta, jobScheduleMeta, jobRunMeta } from "../modules/jobs/job.meta.js";

type Col = {
  key: string;
  type?: string;
  hidden?: boolean;
  immutable?: boolean;
  badge?: { values?: Record<string, unknown> };
};

function column(meta: unknown, key: string): Col | undefined {
  const cols = (meta as { columns?: Col[] }).columns ?? [];
  return cols.find((c) => c.key === key);
}

describe("suspension-meta — the badge census", () => {
  it("job_schedule status badge censuses suspended — the autowired filter renders it", () => {
    const status = column(jobScheduleMeta, "status");
    expect(status?.badge?.values, "status is a badge column").toBeTruthy();
    expect(
      Object.keys(status!.badge!.values!),
      "suspended is a first-class status next to armed/paused/disarmed",
    ).toContain("suspended");
  });

  it("job_run error_code badge censuses every verbatim-recorded code — never a raw key", () => {
    const errorCode = column(jobRunMeta, "error_code");
    const values = Object.keys(errorCode?.badge?.values ?? {});
    for (const code of [
      "AUTH_USER_CONTEXT_MISSING",
      "MESSAGE_KEY_GENERATION_UNKNOWN",
      "MESSAGE_PLAINTEXT_REJECTED",
      "MESSAGE_INTEGRITY_VIOLATION",
      "MESSAGE_DECRYPT_FAILED",
    ]) {
      expect(values, `${code} is verbatim-recorded — the badge must render it`).toContain(code);
    }
  });
});

describe("suspension-meta — the trigger surface", () => {
  it("suspended_at surfaces visible and read-only — never hidden, never form-editable", () => {
    const col = column(jobTriggerMeta, "suspended_at");
    expect(col, "the suspension instant is a served column").toBeTruthy();
    expect(col!.hidden ?? false, "visible — the user must SEE the suspension").toBe(false);
    expect(col!.immutable ?? false, "system-owned — the form never offers it").toBe(true);
  });

  it("suspended_reason surfaces visible and read-only — the why rides next to the when", () => {
    const col = column(jobTriggerMeta, "suspended_reason");
    expect(col, "the suspension reason is a served column").toBeTruthy();
    expect(col!.hidden ?? false, "visible").toBe(false);
    expect(col!.immutable ?? false, "system-owned").toBe(true);
  });
});
