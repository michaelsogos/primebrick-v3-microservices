/**
 * suspension-restore — the reason-aware restore paths (TOC-6b freeze,
 * ratified matrix ALL-A). Zero new machinery: every path wires into an
 * existing facade —
 *
 *   re-registration  → the `service.register` broadcast tap in callable-catalog
 *                      (transient/job_fault/platform_crypto auto-restore);
 *   contract-change  → materializeSystemJobs' drift write in system-triggers
 *                      (module-owned job_fault/platform_crypto — the fix
 *                      travels via release);
 *   manual           → enable-schedule/resume-schedule actions (never for
 *                      identity_config — rejected with guidance, D11-A);
 *   edit             → the trigger entity write hook (identity_config only —
 *                      the configuration write IS the cure).
 *
 * Safe by construction: `suspended` is system-owned, so every restore only
 * ever undoes the system's own action — never user intent. Restore writes
 * clear BOTH columns (NULL) and re-publish `triggers.changed` so the live
 * engine reloads and re-arms; for crypto classes the re-arm is curative by
 * construction (re-declaring re-seals with the current key generation).
 */

import { logger } from "@primebrick/sdk";
import { JobTriggersService, publishTriggerChanged } from "../modules/jobs/jobs.service.js";

/** The system actor writing restores — distinct from the suspension actor
 *  so audit trails read the direction (budget suspends, restore re-arms). */
export const RESTORE_ACTOR = "system:suspension-restore";

/** Classes that auto-restore at target-service re-registration (ratified). */
const AUTO_RESTORE_CLASSES = new Set(["transient", "job_fault", "platform_crypto"]);

/** Classes that restore on module contract-change (ratified — the fix
 *  travels via release). Transient/identity are NOT cured by a contract
 *  change: the environment heals transient, identity needs an edit. */
const CONTRACT_RESTORE_CLASSES = new Set(["job_fault", "platform_crypto"]);

const triggers = new JobTriggersService();

// The pure class predicates live in the leaf module so the entity write
// hooks can use them without an import cycle — re-exported here because
// they ARE the restore contract surface.
export { manualRestoreAllowed, editRestores } from "./suspension-classes.js";

function classOf(reason: string | null | undefined): string {
  return (reason ?? "").split(":")[0] ?? "";
}

/**
 * Auto-restore on target-service re-registration — the `service.register`
 * broadcast IS the fix signal for transient (the environment healed), for
 * job_fault (the fixed binary is back), and for platform_crypto (re-arm
 * re-seals). Only triggers whose target belongs to THIS service restore —
 * the subject prefix owns the wiring. Returns the restored count.
 */
export async function restoreOnServiceRegistration(serviceCode: string): Promise<number> {
  const rows = (await triggers.listSuspended()) as Array<Record<string, unknown>>;
  let restored = 0;
  for (const row of rows) {
    const target = row.target_subject as string | undefined;
    if (!target?.startsWith(`${serviceCode}.`)) continue;
    if (!AUTO_RESTORE_CLASSES.has(classOf(row.suspended_reason as string))) continue;
    if (row.deleted_at != null) continue; // user intent outranks every restore
    await triggers.patchRow(
      row.uuid as string,
      row.version as bigint,
      { suspended_at: null, suspended_reason: null },
      RESTORE_ACTOR,
    );
    publishTriggerChanged(row.uuid);
    restored += 1;
  }
  if (restored > 0) {
    logger.done(`suspension-restore: ${restored} trigger(s) restored on ${serviceCode} re-registration`, { tags: ["jobs"] });
  }
  return restored;
}

/**
 * Contract-change restore — called from materialize when code-owned fields
 * drifted on a module-owned row. The drift write IS the fix arriving via
 * release: when the restore applies, the suspension clear merges into the
 * SAME atomic write (no version dance, no double audit). Returns true when
 * the merged write happened — the caller then skips its own patch.
 */
export async function maybeRestoreOnContractChange(
  row: { uuid: string; version: bigint; system_key?: string | null; suspended_at?: unknown; suspended_reason?: string | null },
  drifted: boolean,
  driftPatch?: Record<string, unknown>,
): Promise<boolean> {
  if (!drifted) return false;
  if (row.system_key == null) return false; // user-owned rows have no declaring module
  if (row.suspended_at == null) return false;
  if (!CONTRACT_RESTORE_CLASSES.has(classOf(row.suspended_reason))) return false;
  await triggers.patchRow(
    row.uuid,
    row.version,
    { ...(driftPatch ?? {}), suspended_at: null, suspended_reason: null },
    RESTORE_ACTOR,
  );
  return true;
}
