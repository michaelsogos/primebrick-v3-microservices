/**
 * rearm-sweep — the convergence pass that re-arms EVERY live notification
 * rule's trigger on the jobs control plane.
 *
 * Why it exists: the arming cascade (`rules.service.ts`) fires on rule
 * writes only. That was sufficient while the jobs engine's trigger table
 * was a persistent store — the trigger row, once written, never needed
 * re-seeding. It is NOT sufficient when the engine's store is rebuilt:
 * an engine re-genesis (the job→chancellor rename migration, disaster
 * recovery, a dev-environment rebuild) starts with an empty trigger
 * table, and no rule write is in flight to re-arm it. Without this sweep
 * every notification rule would silently stop firing — the rule rows
 * look fine, the triggers simply do not exist.
 *
 * This is the data-driven twin of the SDK's built-in system-job cadence
 * (partition-maintenance-job.ts): the SAME triple retry posture —
 *   1. one attempt at boot;
 *   2. a 30s process interval — the engine may be down at boot and
 *      recover later;
 *   3. a re-arm on the `service.gateway_online` broadcast (ecosystem
 *      restart — the moment services re-register).
 *
 * Convergence is safe by construction: `declareSystemJobs` is delta-only
 * — a converged trigger answers `:unchanged`, so a steady-state pass is
 * a cheap request/reply per rule. User-retracted triggers are never
 * resurrected (the materialize `skipped_deleted` guard — arming.ts).
 * Per-rule failures log loud and never abort the pass; a control-plane
 * outage surfaces as warn lines until the engine answers again.
 */
import { logger, NatsClient, SERVICE_SUBJECTS, setProcessInterval } from "@primebrick/sdk";
import { NotificationRulesService } from "./rules.service.js";
import { armRule } from "./arming.js";

const REARM_RETRY_MS = 30_000;

/** One pass over every live rule — best-effort per rule, never throws. */
export async function rearmAllRules(cause: string): Promise<void> {
  try {
    const service = new NotificationRulesService();
    const rows = (await service.listAllLive()) as unknown as Record<string, unknown>[];
    let armed = 0;
    let failed = 0;
    for (const row of rows) {
      try {
        await armRule(row);
        armed++;
      } catch (error) {
        failed++;
        logger.error(`rule ${String(row.uuid)}: rearm sweep (${cause}) failed — retried at the next cadence`, {
          tags: ["herald-rules"],
          error,
        });
      }
    }
    // Steady-state passes are silent at info level — a converged sweep
    // every 30s is the contract, not news. Boot and failures stay loud.
    if (failed > 0 || cause !== "interval") {
      logger.info(`rule rearm sweep (${cause}): ${armed} armed, ${failed} failed out of ${rows.length} live rules`, {
        tags: ["herald-rules"],
      });
    } else {
      logger.debug(`rule rearm sweep (${cause}): ${armed} armed of ${rows.length} live rules`, {
        tags: ["herald-rules"],
      });
    }
  } catch (error) {
    logger.warn(`rule rearm sweep (${cause}) could not list rules — retried at the next cadence`, {
      tags: ["herald-rules"],
      error,
    });
  }
}

/** Wire the triple cadence — call once at boot after the DAL is up. The
 *  boot attempt is detached: a slow/unreachable engine must never hold
 *  the service boot hostage. */
export function installRuleRearmSweep(): void {
  void rearmAllRules("boot");
  setProcessInterval("herald-rules-rearm-retry", REARM_RETRY_MS, () => {
    void rearmAllRules("interval");
  });
  void NatsClient.subscribe(SERVICE_SUBJECTS.GATEWAY_ONLINE, () => rearmAllRules("gateway_online"));
}
