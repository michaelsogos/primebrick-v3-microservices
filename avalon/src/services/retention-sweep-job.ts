/**
 * retention-sweep-job — the drive's version-retention system job
 * (S-QUOTA+RETENTION, feature-drive-file-explorer — ratifiche utente verbatim
 * 2026-12-20, BINDING):
 *
 *  - shapes: off / by_count(keep_versions) / by_date(keep_interval) —
 *    resolution per object: per-file override wins over the global default,
 *    never combined (D2=C)
 *  - THE CURRENT VERSION IS NEVER COUNTED, NEVER PURGED — the binding
 *    verbatim reminder; the keep-count covers HISTORIC versions only
 *  - purge = physical bytes deleted through the governed bytepath seam THEN
 *    the row soft-deleted — bytes-first ordering makes a mid-purge crash
 *    safely retryable (S3 delete is idempotent); a byte-delete failure keeps
 *    the row alive for the next sweep
 *  - convergence by construction: quota accounting is the live-query sum —
 *    every purged byte frees quota with zero counter synchronization
 *
 * The mounting mirrors the SDK's partition-maintenance precedent verbatim:
 * durable callable on `avalon.jobs.retention_sweep` (the fire survives the
 * service being down — a missed night is invisible data accumulation),
 * system-lane verify, system trigger materialized through the governed
 * `jobs.ctl.triggers.materialize` control route, retried until chancellor
 * answers. The schedule row is user-owned after seeding: the admin governs
 * WHEN, the code owns the contract.
 */
import { runWithSession, NatsClient, logger, makeNatsRoutes, serviceLaneVerify, declareSystemJobs, setProcessInterval, SERVICE_SUBJECTS } from "@primebrick/sdk";
import { DomainService, Filter, Project, Sort, field } from "@primebrick/dal-pg";
import { actorSession, entityActor } from "../db/entity-repo.js";
import { ObjectEntity } from "../domain/entities/object_entity.js";
import { ObjectVersionEntity } from "../domain/entities/object_version_entity.js";
import { bytepathService } from "./bytepath.js";
import { policiesService, type RetentionPolicyRow } from "./policies.js";

const JOB_NAME = "jobs.retention_sweep";
const SUBJECT = `avalon.${JOB_NAME}`;
/** Seed cadence — 03:30 UTC daily, offset from partition maintenance (03:00).
 *  The row is user-editable afterwards — the user owns the schedule. */
const SEED_SCHEDULE = "30 3 * * *";
const ARM_RETRY_MS = 30_000;
const ACTOR = "system:avalon-retention-sweep";

const PAYLOAD_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: true,
};
const parsePayload = (raw: unknown): unknown => {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw === "object" && !Array.isArray(raw)) return raw;
  throw new Error(`${JOB_NAME}: payload must be an object or null`);
};

/** Parse the ratified interval vocabulary ('1 day'/'1 month'/'1 year' and
 *  the short forms 1d/1mo/1y, plurals included) into a cutoff date — months
 *  and years are calendar-true, never 30-day approximations. */
export function retentionCutoff(interval: string, now: Date): Date | null {
  const m = /^(\d+)\s*(d|day|days|mo|month|months|y|year|years)$/i.exec(interval.trim());
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const cutoff = new Date(now.getTime());
  if (unit === "d" || unit === "day" || unit === "days") cutoff.setDate(cutoff.getDate() - n);
  else if (unit === "mo" || unit === "month" || unit === "months") cutoff.setMonth(cutoff.getMonth() - n);
  else cutoff.setFullYear(cutoff.getFullYear() - n);
  return cutoff;
}

type VersionRow = {
  uuid: string;
  version: bigint;
  version_seq: bigint | number;
  size_bytes: bigint | number;
  physical_bucket: string;
  physical_key: string;
  created_at: Date;
};

class RetentionSweepRepository extends DomainService<ObjectEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: ObjectEntity,
      actor: entityActor,
      list: { searchableKeys: [], filterableKeys: new Set(["uuid"]) },
    });
  }

  async allObjects(actor: string): Promise<Array<{ uuid: string; current_version_uuid: string | null }>> {
    const rows = await runWithSession(actorSession(actor), () => this.svc.query<{ uuid: string; current_version_uuid: string | null }>(null, {}));
    return (rows ?? []) as Array<{ uuid: string; current_version_uuid: string | null }>;
  }

  async versionsOf(objectUuid: string, actor: string): Promise<VersionRow[]> {
    const rows = await runWithSession(actorSession(actor), () =>
      this.svcFor(ObjectVersionEntity as never).query<VersionRow>(null, {
        filters: [Filter.fieldValue(field(ObjectVersionEntity, "object_uuid"), "=", objectUuid)],
        sorting: [Sort.by(field(ObjectVersionEntity, "version_seq"), "DESC")],
      } as never),
    );
    return (rows ?? []) as unknown as VersionRow[];
  }

  async softDeleteVersion(versionUuid: string, rowVersion: bigint, actor: string): Promise<void> {
    await runWithSession(actorSession(actor), () => this.svcFor(ObjectVersionEntity as never).delete(versionUuid, rowVersion));
  }
}
const repo = new RetentionSweepRepository();

/** One sweep pass — the executor. Returns the run report that lands in
 *  chancellor's job_runs observability. */
export async function runRetentionSweep(): Promise<{ objects_scanned: number; versions_purged: number; bytes_freed: number; errors: number }> {
  const actor = ACTOR;
  const report = { objects_scanned: 0, versions_purged: 0, bytes_freed: 0, errors: 0 };
  // Policies resolve once per pass — the tables are singleton-plus-overrides
  // tiny by design; per-object resolution happens in memory.
  const globalPolicy = await policiesService.globalRetentionRow(actor);
  const objects = await repo.allObjects(actor);
  for (const obj of objects) {
    report.objects_scanned += 1;
    if (!obj.current_version_uuid) continue;
    const versions = await repo.versionsOf(obj.uuid, actor);
    // HISTORIC versions only — the current is outside the retention universe
    // by the binding verbatim: never counted, never purged.
    const historic = (versions ?? []).filter((v) => v.uuid !== obj.current_version_uuid);
    if (historic.length === 0) continue;
    const policy = await policiesService.resolveRetention(obj.uuid, actor) ?? globalPolicy;
    if (!policy || policy.shape === "off") continue;

    let victims: VersionRow[] = [];
    if (policy.shape === "by_count") {
      const keep = Math.max(0, Number(policy.keep_versions ?? 3));
      victims = historic.slice(keep); // newest-first — survivors are the newest `keep` historic
    } else if (policy.shape === "by_date") {
      const cutoff = policy.keep_interval ? retentionCutoff(policy.keep_interval, new Date()) : null;
      if (!cutoff) {
        logger.warn("retention sweep: unparseable keep_interval — object skipped, never a silent purge", { tags: ["avalon", "retention"], object_uuid: obj.uuid, keep_interval: policy.keep_interval });
        continue;
      }
      victims = historic.filter((v) => new Date(v.created_at) < cutoff);
    }

    for (const victim of victims) {
      // belt-and-braces: even a resolution bug must never touch the current
      if (victim.uuid === obj.current_version_uuid) continue;
      try {
        // bytes FIRST — a crash here leaves the row alive and the next sweep
        // retries an idempotent delete; the inverse order would orphan bytes
        await bytepathService.deletePhysicalBytes(victim.physical_bucket, victim.physical_key);
        await repo.softDeleteVersion(victim.uuid, BigInt(victim.version), actor);
        report.versions_purged += 1;
        report.bytes_freed += Number(victim.size_bytes ?? 0);
      } catch (err) {
        report.errors += 1;
        logger.error("retention sweep: purge failed for one version — row kept alive for the next pass", {
          tags: ["avalon", "retention"],
          object_version_uuid: victim.uuid,
          error: (err as Error).message,
        });
      }
    }
  }
  return report;
}

/** Mount the callable + materialize the system trigger — mirrors the SDK's
 *  partition-maintenance precedent verbatim. Called inside onReady. */
export async function mountRetentionSweepJob(): Promise<void> {
  await makeNatsRoutes(
    [
      {
        subject: SUBJECT,
        durable: true,
        permissions: [],
        verify: serviceLaneVerify,
        payload_schema: { schema: PAYLOAD_JSON_SCHEMA, parse: parsePayload },
        label_key: "avalon.callable.retention_sweep.label",
        description_key: "avalon.callable.retention_sweep.desc",
        handler: async () => {
          logger.info("retention sweep fired", { tags: ["jobs", "avalon", "retention"] });
          const report = await runRetentionSweep();
          logger.done(`retention sweep done — ${report.versions_purged} versions purged, ${report.bytes_freed} bytes freed`, { tags: ["jobs", "avalon", "retention"] });
          return report;
        },
      },
    ],
    { serviceCode: "avalon" },
  );
  logger.done(`retention sweep callable ready on ${SUBJECT}`, { tags: ["jobs"] });

  let armed = false;
  const tryDeclare = async (reason: string): Promise<void> => {
    if (armed) return;
    try {
      const results = await declareSystemJobs(
        [
          {
            key: JOB_NAME,
            name: "avalon-retention-sweep",
            schedule_spec: SEED_SCHEDULE,
            target_subject: SUBJECT,
            run_as: "system",
          },
        ],
        { timeoutMs: 3000 },
      );
      armed = true;
      logger.done(
        `retention sweep system trigger materialized (${results.map((r) => `${r.key}:${r.action}`).join(", ")})`,
        { tags: ["jobs"] },
      );
    } catch (err) {
      logger.warn(
        `retention sweep materialize failed (${reason}): ${err instanceof Error ? err.message : err} — retry pending`,
        { tags: ["jobs"] },
      );
    }
  };

  void tryDeclare("boot");
  setProcessInterval("avalon-retention-materialize-retry", ARM_RETRY_MS, () => {
    void tryDeclare("interval");
  });
  await NatsClient.subscribe(SERVICE_SUBJECTS.GATEWAY_ONLINE, () => tryDeclare("gateway_online"));
}
