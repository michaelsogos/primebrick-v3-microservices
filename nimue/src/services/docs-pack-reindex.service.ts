/**
 * Docs-pack re-pull/reindex — the shared logic behind every "go fetch the
 * packs again" trigger: lifecycle subscriber events, the admin reindex
 * endpoint, and the dev `docs:reindex` script. One code path so ingest
 * behaviour (fetch → hash-diff → repo-scoped stale delete → ingest log)
 * can never drift between triggers.
 */
import { logger, fetchDocsPack, requireActor, SYSTEM_ACTOR, callNats, runWithSession, type DocsPackPayload } from "@primebrick/sdk";
import { DomainService } from "@primebrick/dal-pg";
import { ingestDocsPack } from "./docs-pack-ingest.js";
import type { PipelineStats } from "./embedding-pipeline.js";
import { DocsIngestLogEntity } from "../domain/entities/docs_ingest_log_entity.js";
import { actorSession, entityActor } from "../db/entity-repo.js";
import { aiConfig } from "../config/ai-config.js";
import { SerialTaskQueue } from "./serial-task-queue.js";
import { isLaneFrame } from "./docs-pack-lane-filter.js";

/**
 * The ingestion serialization primitive shared by every writer of the
 * docs_kb corpus (Batch G): ingestion passes and unregistration deletes
 * never overlap — one piece of corpus work at a time. The measured cost
 * of the free-for-all: parallel passes deadlocking on docs_kb tuples and
 * cascading into unique-constraint noise while the embedding model was
 * loaded twice into memory.
 */
export const docsIngestionQueue = new SerialTaskQueue();

export type DocsIngestTrigger =
  | "startup"
  | "register"
  | "interval"
  | "manual"
  | "dev_script";

export interface ReindexResult {
  service: string;
  repo?: string;
  ok: boolean;
  stats?: PipelineStats;
  error?: string;
}

export interface PulledPack {
  service: string;
  payload?: DocsPackPayload;
  error?: string;
}

type DocsIngestLogT = DocsIngestLogEntity & Record<string, unknown>;

/** DocsPackReindexService — owns the pull→ingest→log pipeline and the
 *  `docs_ingest_log` write through `svc` (was `docs-pack-reindex.ts`). */
export class DocsPackReindexService extends DomainService<DocsIngestLogT> {
  constructor() {
    super({
      entity: DocsIngestLogEntity as never,
      actor: entityActor,
      // Append-only log — RPC-served history, no search surface.
      list: { searchableKeys: [], filterableKeys: new Set() },
    });
  }

  /** Persist one row per ingest run — admin "perché, da chi, quando" history.
   *  `actor` is log data: the session user UUID for manual reindex, "system"
   *  for lifecycle triggers (requireActor throws outside an HTTP session). */
  private async logDocsIngest(
    serviceCode: string,
    repo: string | undefined,
    trigger: DocsIngestTrigger,
    stats: PipelineStats | undefined,
    error: string | undefined,
  ): Promise<void> {
    let actor: string;
    try {
      actor = requireActor();
    } catch {
      actor = SYSTEM_ACTOR;
    }
    try {
      await runWithSession(actorSession(actor), () =>
        this.svc.create({
          repo: repo ?? undefined,
          service_code: serviceCode,
          trigger_source: trigger,
          ok: error == null,
          stats: stats ?? {},
          error: error ?? undefined,
        }));
    } catch (err) {
      logger.warn(`docs_ingest_log write failed: ${err instanceof Error ? err.message : err}`, { tags: ["docs-pack"] });
    }
  }

/**
 * Single-attempt pack pull + ingest (R.52). The retry train is extinct:
 * the hash gate only closes on success, so a failed pull is retried by the
 * next announcement frame within one cadence — repetition IS the retry,
 * and failure-blind trains of six requests are no longer conceivable.
 * A boot race resolves itself in at most one 30s cadence; documentation
 * ingestion has no tighter requirement.
 */
  async pullAndIngest(
    baseUrl: string,
    serviceCode: string,
    trigger: DocsIngestTrigger = "register",
  ): Promise<ReindexResult> {
    // Self-serializing by construction (Batch G): no caller can ever overlap
    // two ingestion passes — the queue is enforced here, not at call sites.
    return docsIngestionQueue.enqueue(() => this.pullAndIngestInner(baseUrl, serviceCode, trigger));
  }

  private async pullAndIngestInner(
    baseUrl: string,
    serviceCode: string,
    trigger: DocsIngestTrigger,
  ): Promise<ReindexResult> {
    try {
      const payload = await fetchDocsPack(baseUrl);
      const stats = await ingestDocsPack(payload);
      logger.info(
        `Ingested the documentation pack of service ${serviceCode} — ${stats.chunks_embedded} chunks embedded, ${stats.chunks_skipped} unchanged, ${stats.chunks_deleted} removed (${stats.docs_loaded} docs, repo "${payload.manifest.repo}")`,
        { tags: ["docs-pack"] },
      );
      await this.logDocsIngest(serviceCode, payload.manifest.repo, trigger, stats, undefined);
      return { service: serviceCode, repo: payload.manifest.repo, ok: true, stats };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn(
        `docs-pack pull of ${serviceCode} failed — the next hash announcement retries (rendezvous by repetition)`,
        { tags: ["docs-pack"], error: message },
      );
      await this.logDocsIngest(serviceCode, undefined, trigger, undefined, message);
      return { service: serviceCode, ok: false, error: message };
    }
  }

/**
 * Re-pull every live service that exposes the `docs_pack` capability plus
 * the BE itself (the BE never publishes service.register — it IS the
 * registry). `repo` narrows to one pack for targeted rebuilds.
 */
  /** Live services that ship a docs pack, BE first (it never registers — it IS the registry).
   *  Resolved via the governed `service.registry.get` NATS route — under schema
   *  sovereignty no US may read public.service_registry directly. */
  private async docsPackTargets(beBaseUrl?: string): Promise<Array<{ code: string; base_url: string }>> {
    let rows: Array<{ code: string; base_url: string }> = [];
    try {
      const res = await callNats<Array<{ code: string; base_url: string }>>(
        "service.registry.get",
        { capability: "docs_pack" },
        { timeoutMs: 3000 },
      );
      rows = Array.isArray(res) ? res : [];
    } catch (err) {
      logger.warn("service.registry.get (docs_pack) failed — BE-only reindex this run", {
        tags: ["docs-pack"],
        error: err instanceof Error ? err.message : err,
      });
    }
    // Fleet-only (Batch G): lane-born rows are noise for the platform KB —
    // the manual reindex and the drift check must skip them exactly like the
    // lifecycle subscriber does, or an operator-triggered reindex would
    // re-ingest lane work-in-progress right back in.
    const fleetRows = rows.filter((r) => !isLaneFrame(r.code, { base_url: r.base_url }));
    return [
      { code: "backend", base_url: beBaseUrl ?? aiConfig("be_base_url") ?? "http://localhost:3001" },
      ...fleetRows,
    ];
  }

  async reindexDocsPacks(
    opts: { repo?: string; trigger?: DocsIngestTrigger; beBaseUrl?: string } = {},
  ): Promise<ReindexResult[]> {
    const trigger = opts.trigger ?? "manual";
    const results: ReindexResult[] = [];
    for (const s of await this.docsPackTargets(opts.beBaseUrl)) {
      const r = await this.pullAndIngest(s.base_url, s.code, trigger);
      if (opts.repo && r.repo && r.repo !== opts.repo) continue;
      results.push(r);
    }
    return results;
  }

  /**
   * Fetch every live pack WITHOUT ingesting — the source side of the drift
   * check. Fail-fast per service (no retry): a status call reports the
   * error, it does not repair it.
   */
  async pullAllPacks(opts: { beBaseUrl?: string } = {}): Promise<PulledPack[]> {
    const out: PulledPack[] = [];
    for (const s of await this.docsPackTargets(opts.beBaseUrl)) {
      try {
        out.push({ service: s.code, payload: await fetchDocsPack(s.base_url) });
      } catch (err) {
        out.push({ service: s.code, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return out;
  }
}
