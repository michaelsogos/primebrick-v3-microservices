/**
 * Docs-pack lifecycle subscriber — pulls a service's documentation pack
 * when its announced content hash is new or changed, ingests it into the
 * KB under the pack's repo key, and drops that repo's docs on unregister.
 *
 * Pull-on-change (R.52): bricks declare their pack's content hash inside
 * every registration frame (zero marginal cost — the frames exist anyway);
 * non-registering pack servers (the backend — it IS the registry) announce
 * the same hash on service.docs_pack_announce. The hash gate pulls only on
 * change or first sight, so steady state is ZERO pulls, identical instances
 * of one brick cost one pull total, and services without a pack declare
 * nothing and are never even queried. A failed pull never closes the gate —
 * the next frame retries — so the in-pull retry train is extinct.
 *
 * Fire-and-forget by design: ingestion is idempotent (content-hash diff),
 * failures are logged and never block registration.
 */

import {
  logger,
  NatsClient,
  SERVICE_SUBJECTS,
  type ServiceRegisterPayload,
  type ServiceUnregisterPayload,
  type ServiceDocsPackAnnouncePayload,
} from "@primebrick/sdk";
import { DocsPackReindexService } from "../../services/docs-pack-reindex.service.js";
import { DocsPackHashGate } from "../../services/docs-pack-hash-gate.js";
import { deleteRepoDocs } from "../../services/docs-kb.service.js";
import { aiConfig } from "../../config/ai-config.js";

/** service code → KB repo key, so unregister deletes the right corpus. */
const repoByService = new Map<string, string>();
const reindexer = new DocsPackReindexService();
const gate = new DocsPackHashGate();

function gatedPull(code: string, baseUrl: string, hash: string | undefined): void {
  // Atomic decision: true exactly once per hash change — concurrent frames
  // of identical instances can never double-pull while one is in flight.
  if (!gate.tryBeginPull(code, hash)) return;
  // fire-and-forget: never block lifecycle. recordIngest only on success —
  // a failed pull abandons the mark, the gate stays open, the next frame retries.
  void reindexer.pullAndIngest(baseUrl, code, "register").then((r) => {
    if (r.ok && hash) {
      gate.recordIngest(code, hash);
    } else {
      gate.abandonPull(code);
    }
    if (r.repo) repoByService.set(code, r.repo);
  });
}

export async function startDocsPackSubscriber(): Promise<void> {
  await NatsClient.subscribe<ServiceRegisterPayload>(SERVICE_SUBJECTS.REGISTER, async (p) => {
    if (!p.docs_pack_hash) return;
    gatedPull(p.code, p.base_url, p.docs_pack_hash);
  });

  await NatsClient.subscribe<ServiceDocsPackAnnouncePayload>(SERVICE_SUBJECTS.DOCS_PACK_ANNOUNCE, async (p) => {
    // The frame carries no base_url by design: how to reach the backend is
    // deployment topology, knowledge that lives in nimue's own config.
    const baseUrl = aiConfig("be_base_url") ?? "http://localhost:3001";
    gatedPull(p.code, baseUrl, p.docs_pack_hash);
  });

  await NatsClient.subscribe<ServiceUnregisterPayload>(SERVICE_SUBJECTS.UNREGISTER, async (p) => {
    gate.forget(p.code);
    const repo = repoByService.get(p.code) ?? p.code;
    const deleted = await deleteRepoDocs(repo);
    repoByService.delete(p.code);
    if (deleted > 0) {
      logger.info(`Service ${p.code} unregistered — removed ${deleted} knowledge-base chunks of repo "${repo}"`, { tags: ["docs-pack"] });
    }
  });

  // No startup pull, no backend interval: the backend announces its hash
  // on the 30s cadence like everyone else, and the gate treats a restarted
  // nimue's empty memory as "unknown hash" — convergence is rendezvous by
  // repetition, self-healing by construction.

  logger.info("Subscribed to service lifecycle events for documentation packs", { tags: ["docs-pack"] });
}
