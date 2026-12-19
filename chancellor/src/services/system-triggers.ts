/**
 * system-triggers — the materialize reconcile for module-declared jobs.
 *
 * A module's system jobs are DECLARED in its code and materialized onto
 * `chancellor.job_triggers` at registration (`system_key` = the stable job id).
 * The row is then the declaration of record the triggers engine reads —
 * the user governs `schedule_spec` and `name`, the code owns the
 * interchange contract (source, destination, run_as, payload_map,
 * filter).
 *
 * Reconcile rule ("cosa, non quando" — the declaration wins on the
 * contract, the user wins on the schedule):
 *   - row absent            → insert (the decl seeds schedule_spec + name)
 *   - row soft-deleted      → SKIP, never resurrect — user disablement is
 *                             the same protection the old infra
 *                             suppression gate gave, expressed by the row
 *   - code-owned field drift → update ONLY the drifted fields (delta-only
 *                             writes — never a no-op UPDATE, never an
 *                             audit/version churn for nothing)
 *   - user-owned fields     → never touched after insert
 *
 * `jobs.ctl.triggers.changed` publishes ONLY on an actual write — the
 * engine's existing `refreshTrigger` re-derive does the arm work;
 * reconcile itself never arms or reschedules.
 */

import { newUuidV7 } from "@primebrick/dal-pg";
import { logger } from "@primebrick/sdk";
import { JobTriggerEntity } from "../domain/entities/job_trigger_entity.js";
import { canonJson } from "../utils/canon-json.js";
import { JobTriggersService, publishTriggerChanged } from "../modules/jobs/jobs.service.js";
import { maybeRestoreOnContractChange } from "./suspension-restore.js";

/** Owning entity surface — module-scope (I/O-free ctor, lazy DAL). */
const triggers = new JobTriggersService();

/** Fields the declaration owns — drift on any of them means the release
 *  changed the interchange contract and the row MUST follow. The same
 *  set the form/wire freeze on system rows — ONE ownership matrix. */
export const CODE_OWNED_TRIGGER_FIELDS = [
  "event_subject",
  "target_subject",
  "run_as",
  "payload_map",
  "filter",
] as const;

export interface SystemJobDecl {
  key: string;
  name: string;
  schedule_spec?: string;
  event_subject?: string;
  target_subject: string;
  run_as: "system" | "author" | "originator";
  filter?: unknown;
  payload_map?: unknown;
}

export interface MaterializeResult {
  key: string;
  action: "inserted" | "updated" | "unchanged" | "skipped_deleted";
  uuid?: string;
  changed_fields?: string[];
}

/** Row lookup by the reconcile anchor — deleted rows INCLUDED: a
 *  soft-deleted system trigger is user disablement, never silently
 *  resurrected. */
async function findBySystemKey(key: string): Promise<Record<string, unknown> | undefined> {
  return triggers.findBySystemKey(key);
}

/**
 * Reconcile one declared system job against its row. Delta-only writes:
 * code-owned fields update when they differ (canonical compare — a
 * key-reordered jsonb echo is NOT drift), user-owned fields are never
 * written after insert.
 */
async function reconcileOne(caller: string, decl: SystemJobDecl): Promise<MaterializeResult> {
  const actor = `system:${caller}`;
  const row = await findBySystemKey(decl.key);

  if (!row) {
    const uuid = newUuidV7();
    await triggers.insertSystemRow(
      {
        uuid,
        name: decl.name,
        system_key: decl.key,
        event_subject: decl.event_subject ?? null,
        schedule_spec: decl.schedule_spec ?? null,
        target_subject: decl.target_subject,
        payload_map: decl.payload_map ?? null,
        filter: decl.filter ?? null,
        run_as: decl.run_as,
      },
      actor,
    );
    publishTriggerChanged(uuid);
    return { key: decl.key, action: "inserted", uuid };
  }

  const uuid = row.uuid as string;
  if (row.deleted_at != null) {
    logger.warn(
      `system job "${decl.key}": row ${uuid} is disabled (soft-deleted) — reconcile skips it; restore it or drop the declaration`,
      { tags: ["jobs"] },
    );
    return { key: decl.key, action: "skipped_deleted", uuid };
  }

  const declValues = decl as unknown as Record<string, unknown>;
  const drifted = CODE_OWNED_TRIGGER_FIELDS.filter(
    (f) => canonJson(row[f]) !== canonJson(declValues[f] ?? null),
  );
  if (drifted.length === 0) return { key: decl.key, action: "unchanged", uuid };

  const patch = Object.fromEntries(drifted.map((f) => [f, declValues[f] ?? null]));
  // `version` is the auditable write's optimistic-concurrency token —
  // the row read above carries it, so a user edit racing the reconcile
  // fails loudly instead of silently losing either side's write.
  //
  // Contract-change restore (ratified matrix): when the row is a suspended
  // module-owned trigger whose reason class the contract-change path owns
  // (job_fault/platform_crypto), the drift write IS the fix arriving via
  // release — the suspension clear merges into the SAME atomic write.
  const merged = await maybeRestoreOnContractChange(
    row as unknown as Parameters<typeof maybeRestoreOnContractChange>[0],
    true,
    patch,
  );
  if (!merged) {
    await triggers.patchRow(uuid, row.version as bigint, patch, actor);
  }
  publishTriggerChanged(uuid);
  return { key: decl.key, action: "updated", uuid, changed_fields: drifted };
}

/** Reconcile a caller's whole declared job set — the materialize route's
 *  single service call. */
export async function materializeSystemJobs(
  caller: string,
  jobs: SystemJobDecl[],
): Promise<MaterializeResult[]> {
  const results: MaterializeResult[] = [];
  for (const decl of jobs) {
    results.push(await reconcileOne(caller, decl));
  }
  return results;
}

export interface RetractRearmResult {
  key: string;
  action: "retracted" | "already_retracted" | "rearmed" | "already_armed" | "not_found";
  uuid?: string;
}

/**
 * Retract (soft-delete) system-keyed rows — the disarm half of the dynamic
 * cascade contract. A rule-scoped arming is user intent expressed through
 * the owning service's governed surface; the cascade channel exists so the
 * owner can lifecycle its own keyed rows without ever touching the table
 * directly. Namespace enforcement lives in the route; this is the write.
 *
 * The flip goes through the canonical svc delete path — audit row,
 * entity-changed marker and the engine's refreshTrigger re-derive all fire,
 * so a retracted trigger disarms in the engine exactly like an
 * admin-disabled one.
 */
export async function retractSystemJobs(caller: string, keys: string[]): Promise<RetractRearmResult[]> {
  const actor = `system:${caller}`;
  const results: RetractRearmResult[] = [];
  for (const key of keys) {
    const row = await findBySystemKey(key);
    if (!row) {
      results.push({ key, action: "not_found" });
      continue;
    }
    const uuid = row.uuid as string;
    if (row.deleted_at != null) {
      results.push({ key, action: "already_retracted", uuid });
      continue;
    }
    await triggers.setSystemDeleted(uuid, row.version as bigint, true, actor);
    publishTriggerChanged(uuid);
    results.push({ key, action: "retracted", uuid });
  }
  return results;
}

/**
 * Rearm (restore) system-keyed rows — the reverse cascade. This is NOT the
 * resurrection the materialize guard refuses: the guard blocks CODE-driven
 * resurrection (a re-declaration silently undoing user disablement), while
 * here the restore is the explicit inverse action of the owner — exactly
 * the path the guard itself prescribes ("restore it or drop the
 * declaration"). A rearm on a missing row is `not_found` — the caller's
 * materialize pass right after performs the insert, so enable-after-never-
 * armed and re-enable-after-disable converge through the same cascade.
 */
export async function rearmSystemJobs(caller: string, keys: string[]): Promise<RetractRearmResult[]> {
  const actor = `system:${caller}`;
  const results: RetractRearmResult[] = [];
  for (const key of keys) {
    const row = await findBySystemKey(key);
    if (!row) {
      results.push({ key, action: "not_found" });
      continue;
    }
    const uuid = row.uuid as string;
    if (row.deleted_at == null) {
      results.push({ key, action: "already_armed", uuid });
      continue;
    }
    await triggers.setSystemDeleted(uuid, row.version as bigint, false, actor);
    publishTriggerChanged(uuid);
    results.push({ key, action: "rearmed", uuid });
  }
  return results;
}
