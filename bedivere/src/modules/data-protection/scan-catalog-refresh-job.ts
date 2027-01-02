/**
 * Scan-catalog refresh system job — the convergence machinery of the
 * federated scan catalog (M-DP.3d).
 *
 * Why pull-based, never a lifecycle subscription: bricks re-register every
 * 30s by ratified mesh design (R.48 rendezvous-by-repetition), re-asserting
 * the full endpoints payload each time — so service_registry is always
 * fresh within half a minute, and a periodic pull converges the catalog
 * completely with zero new coupling. The system-job shape is the uniform
 * platform machinery: the user owns the schedule afterwards (chancellor
 * job_triggers), the run is visible in the job log, the reconcile protects
 * a user-disabled trigger from resurrection.
 *
 * Refresh physics: the diff is idempotent — a sweep that changes nothing
 * writes nothing. Schema deploys converge within one sweep; a brick
 * vanishing from the mesh retires its columns softly (never destroyed).
 */

import {
  logger,
  makeNatsRoutes,
  serviceLaneVerify,
  declareSystemJobs,
  currentServiceCode,
  ValidationError,
} from "@primebrick/sdk";
import { ScanCatalogService } from "./scan-catalog.service.js";

const JOB_NAME = "scan_catalog_refresh";
/** Seed cadence — five minutes: schema deploys converge within one sweep,
 *  the user owns the schedule afterwards (chancellor owns the row). */
const SEED_SCHEDULE = "@every 5m";
const ARM_RETRY_MS = 30_000;

const PAYLOAD_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: true,
};
const parsePayload = (raw: unknown): unknown => {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw === "object" && !Array.isArray(raw)) return raw;
  throw new ValidationError(`${JOB_NAME}: payload must be an object or null`);
};

/** One refresh sweep — returns the summary for the job log. Exported for
 *  the boot-time immediate pass (same machinery, no duplicate logic). */
export async function runCatalogRefreshSweep() {
  const catalog = new ScanCatalogService();
  return catalog.refreshFromFleetCensus();
}

export async function mountScanCatalogRefreshJob(): Promise<void> {
  const svc = currentServiceCode();
  const subject = `${svc}.${JOB_NAME}`;

  await makeNatsRoutes(
    [
      {
        subject,
        durable: true,
        permissions: [],
        verify: serviceLaneVerify,
        payload_schema: { schema: PAYLOAD_JSON_SCHEMA, parse: parsePayload },
        label_key: `bedivere.callable.${JOB_NAME}.label`,
        description_key: `bedivere.callable.${JOB_NAME}.desc`,
        handler: async () => {
          logger.info(`${JOB_NAME} fired`, { tags: ["jobs"] });
          const summary = await runCatalogRefreshSweep();
          logger.done(
            `${JOB_NAME} done — ${summary.inserted} inserted, ${summary.resolved} resolved, ` +
              `${summary.rewatched} rewatched, ${summary.retired} retired across ${summary.services_diffed} censused services` +
              (summary.services_without_census.length > 0 ? ` — scan-invisible: ${summary.services_without_census.join(", ")}` : ""),
            { tags: ["jobs"] },
          );
          return summary;
        },
      },
    ],
    { serviceCode: svc },
  );
  logger.done(`${JOB_NAME} callable ready on ${subject}`, { tags: ["jobs"] });

  let armed = false;
  const tryDeclare = async (reason: string): Promise<void> => {
    if (armed) return;
    try {
      // The control route REJECTS on validation/namespace failure — the
      // exception is the failure path, never a filtered status. Reconcile
      // is idempotent: re-declaring is a pure read, a disabled row is
      // never resurrected (partition-maintenance precedent verbatim).
      const results = await declareSystemJobs(
        [
          {
            key: JOB_NAME,
            name: `${svc}-scan-catalog-refresh`,
            schedule_spec: SEED_SCHEDULE,
            target_subject: subject,
            run_as: "system",
          },
        ],
        { timeoutMs: 3000 },
      );
      armed = true;
      logger.done(
        `${JOB_NAME} system trigger materialized (${results.map((r) => `${r.key}:${r.action}`).join(", ")}) — ${reason}`,
        { tags: ["jobs"] },
      );
    } catch (err) {
      logger.warn(
        `${JOB_NAME} materialize failed (${reason}): ${err instanceof Error ? err.message : err} — retry in ${ARM_RETRY_MS / 1000}s`,
        { tags: ["jobs"] },
      );
    }
  };

  await tryDeclare("boot");
  if (!armed) {
    const timer = setInterval(() => void tryDeclare("retry"), ARM_RETRY_MS);
    if (typeof timer.unref === "function") timer.unref();
  }
}
