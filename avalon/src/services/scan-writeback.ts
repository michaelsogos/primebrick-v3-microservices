/**
 * ScanWritebackService — the governed writeback of scan verdicts (S4
 * writeback rework, 2026-12-18).
 *
 * avscan is a pure scanner: bytes in, verdict facts out, zero database.
 * This service consumes those facts from the AVSCAN stream and performs
 * the scan_state transition INSIDE the avalon service's governed write
 * path — the dal repository fires entity events automatically (the
 * notification substrate), audit columns stamp through the actor pipeline,
 * optimistic concurrency and tenant authority apply like every write in
 * the platform. The pre-rework world (avscan raw-SQL direct into this
 * schema) fired nothing and audited nothing — the single most security-
 * relevant transition of the platform was the one write no one could see.
 *
 * Doctrine (dal-pg domain-service doc): reads via the code-authored DSL
 * doors, writes inside the declared `svc.transaction` seam, actor explicit
 * on every repo op. Owning entity: object_version — the transition target.
 *
 * Semantics preserved verbatim from the retired avscan writeback:
 * - CAS-equivalent on scan_state: a version not 'pending' is already
 *   resolved — the fact is acked idempotently, never re-applied.
 * - evidence rows in scan_events carry the scanner's layer vocabulary.
 * - the version update lands BEFORE the quarantine case insert inside one
 *   transaction — the quarantine trigger reads scan_state at insert time.
 * - terminal scan errors open scan_error cases with the full error text.
 *
 * The L1 hash-reputation re-check lives HERE now: the digest is ingest-time
 * truth on the version row, the feed may have learned it after ingest, and
 * the hit convicts even a scan-errored object — correctness the old
 * pre-scan check could not deliver. Cost: known-bad bytes still travel
 * through clamd — accepted, ledgered in the design.
 */
import { runWithSession, logger } from "@primebrick/sdk";
import { DomainService, field, Filter } from "@primebrick/dal-pg";
import { actorSession, entityActor } from "../db/entity-repo.js";
import { ObjectVersionEntity } from "../domain/entities/object_version_entity.js";
import { ScanEventEntity } from "../domain/entities/scan_event_entity.js";
import { ObjectEntity } from "../domain/entities/object_entity.js";
import { NamespaceEntity } from "../domain/entities/namespace_entity.js";
import { QuarantineCaseEntity } from "../domain/entities/quarantine_case_entity.js";
import { ThreatIntelHashEntity } from "../domain/entities/threat_intel_hash_entity.js";
import { ConfigEntryEntity } from "../domain/entities/config_entry_entity.js";

const ACTOR = "avscan";

export interface ScanVerdictFacts {
  object_version_uuid: string;
  verdict: "clean" | "infected" | "error";
  engine: string;
  signature_version: string | null;
  events: Array<{ layer: string; result: string; detail: Record<string, unknown> }>;
}

export interface ScanAttemptFailureFacts {
  object_version_uuid: string;
  attempt: number;
  engine: string;
  error: string;
}

export class ScanWritebackService extends DomainService<ObjectVersionEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: ObjectVersionEntity,
      actor: entityActor,
      list: { searchableKeys: ["physical_key"], filterableKeys: new Set(["uuid", "object_uuid", "scan_state"]) },
    });
  }

  private async configInt(key: string, fallback: number): Promise<number> {
    const row = await this.svcFor(ConfigEntryEntity as never).find<{ value?: string }>(null, {
      filters: [Filter.fieldValue(field(ConfigEntryEntity, "key"), "=", key)],
      throwIfNotFound: false,
    });
    const n = row?.value == null ? NaN : Number.parseInt(row.value, 10);
    return Number.isFinite(n) ? n : fallback;
  }

  /** Terminal verdict application — one governed transaction. Idempotent
   *  on redelivery by the scan_state guard. */
  async applyVerdict(facts: ScanVerdictFacts): Promise<void> {
    const versionRow = await this.svcFor(ObjectVersionEntity as never).find<{
      uuid: string;
      version: bigint;
      object_uuid: string;
      scan_state: string;
      sha256: string;
      size_bytes: bigint;
      scan_detail: Record<string, unknown>;
    }>(null, {
      filters: [Filter.fieldValue(field(ObjectVersionEntity, "uuid"), "=", facts.object_version_uuid)],
      throwIfNotFound: false,
    });
    if (!versionRow) {
      logger.warn("scan-writeback: verdict for unknown version — idempotent ack", { tags: ["avalon"], object_version_uuid: facts.object_version_uuid });
      return;
    }
    if (versionRow.scan_state !== "pending") {
      logger.info("scan-writeback: version already resolved — idempotent ack", {
        tags: ["avalon"],
        object_version_uuid: facts.object_version_uuid,
        scan_state: versionRow.scan_state,
      });
      return;
    }

    // L1 hash-reputation re-check at writeback time — the feed may have
    // learned the hash after ingest. The hit convicts unconditionally:
    // even a scan-errored object matching threat intel is infected, never
    // merely errored.
    const threatHit = await this.svcFor(ThreatIntelHashEntity as never).find<{ uuid: string }>(null, {
      filters: [Filter.fieldValue(field(ThreatIntelHashEntity, "sha256"), "=", versionRow.sha256)],
      throwIfNotFound: false,
    });

    let verdict = facts.verdict;
    const events = [...facts.events];
    if (threatHit) {
      events.unshift({
        layer: "l1_hash_reputation",
        result: "infected",
        detail: { sha256: versionRow.sha256, detail: "sha256 matches threat intelligence feed (writeback-time re-check)" },
      });
      if (verdict !== "infected") {
        logger.warn("scan-writeback: threat-intel override — verdict convicted to infected", {
          tags: ["avalon"],
          object_version_uuid: facts.object_version_uuid,
          scanner_verdict: verdict,
        });
        verdict = "infected";
      }
    }

    const retentionDays = await this.configInt("quarantine_retention_days", 90);

    // denormalized notification snapshot (D1 ratified 2026-12-18) — the case
    // carries the facts a security mail needs, extending the pre-existing
    // engine/signature/reason snapshot pattern. Reads stay inside this
    // schema on this service's own entities: zero sovereignty surface, and
    // they sit outside the transaction like every read here — the write seam
    // stays minimal. The automatic entity event on case create then IS the
    // mail-ready payload — no authored emission anywhere.
    const needsCase = verdict === "infected" || verdict === "error";
    const objectRow = needsCase
      ? await this.svcFor(ObjectEntity as never).find<{ key: string; namespace_uuid: string }>(null, {
          filters: [Filter.fieldValue(field(ObjectEntity, "uuid"), "=", versionRow.object_uuid)],
          throwIfNotFound: false,
        })
      : null;
    const namespaceRow = objectRow
      ? await this.svcFor(NamespaceEntity as never).find<{ code: string }>(null, {
          filters: [Filter.fieldValue(field(NamespaceEntity, "uuid"), "=", objectRow.namespace_uuid)],
          throwIfNotFound: false,
        })
      : null;

    await this.svc.transaction(async (repo) => {
      // the version transition FIRST — the quarantine trigger reads
      // scan_state at case insert time (ordering preserved from the
      // retired writeback, verbatim).
      await repo.update(
        ObjectVersionEntity,
        {
          uuid: versionRow.uuid,
          version: versionRow.version,
          scan_state: verdict,
          scan_engine: facts.engine,
          scan_signature_version: facts.signature_version,
          // merge, never overwrite (TIC 2027-01-01): the ingest-time scan_detail
          // carries the format-validation facts — declared_mime is the rescan
          // consistency input, claimed_format the validation evidence. The L3
          // verdict ADDS its own keys on top of that truth.
          scan_detail: { ...(versionRow.scan_detail ?? {}), scanner: "avscan", events: events.length },
          scanned_at: new Date(),
        } as never,
        { actor: ACTOR },
      );
      for (const ev of events) {
        await repo.add(
          ScanEventEntity,
          {
            object_version_uuid: versionRow.uuid,
            layer: ev.layer,
            result: ev.result,
            engine: facts.engine,
            signature_version: facts.signature_version,
            detail: ev.detail,
          } as never,
          { actor: ACTOR },
        );
      }
      if (verdict === "infected" || verdict === "error") {
        const caseType = verdict === "infected" ? "infected" : "scan_error";
        const errorDetail = events.find((e) => e.result === "error")?.detail?.error;
        const infectedDetail = events.find((e) => e.result === "infected")?.detail;
        const reason =
          verdict === "infected"
            ? (infectedDetail?.signature ? `clamav detection: ${infectedDetail.signature}` : infectedDetail?.detail ? `${infectedDetail.detail}` : "infected verdict")
            : `scan engine terminal error: ${typeof errorDetail === "string" ? errorDetail : "unknown"}`;
        await repo.add(
          QuarantineCaseEntity,
          {
            object_uuid: versionRow.object_uuid,
            object_version_uuid: versionRow.uuid,
            status: "open",
            case_type: caseType,
            reason,
            engine: facts.engine,
            signature_version: facts.signature_version,
            retention_until: new Date(Date.now() + retentionDays * 86400000),
            object_key: objectRow?.key ?? null,
            namespace_code: namespaceRow?.code ?? null,
            sha256: versionRow.sha256,
            size_bytes: versionRow.size_bytes,
          } as never,
          { actor: ACTOR },
        );
      }
    });
    logger.info("scan-writeback: verdict applied", { tags: ["avalon"], object_version_uuid: facts.object_version_uuid, verdict });
  }

  /** Per-attempt failure evidence — one governed insert. Duplicates under
   *  redelivery are the accepted at-least-once cost (identical exposure in
   *  the retired writeback): evidence is additive, never destructive. */
  async recordAttemptFailure(facts: ScanAttemptFailureFacts): Promise<void> {
    const versionRow = await this.svcFor(ObjectVersionEntity as never).find<{ scan_state: string }>(null, {
      filters: [Filter.fieldValue(field(ObjectVersionEntity, "uuid"), "=", facts.object_version_uuid)],
      throwIfNotFound: false,
    });
    if (!versionRow || versionRow.scan_state !== "pending") return;
    await runWithSession(actorSession(ACTOR), () =>
      this.svcFor(ScanEventEntity as never).create({
        object_version_uuid: facts.object_version_uuid,
        layer: "l3_clamav",
        result: "error",
        engine: facts.engine,
        detail: { error: facts.error, attempt: facts.attempt },
      } as never),
    );
  }
}

let singleton: ScanWritebackService | null = null;
export function getScanWritebackService(): ScanWritebackService {
  if (!singleton) singleton = new ScanWritebackService();
  return singleton;
}
