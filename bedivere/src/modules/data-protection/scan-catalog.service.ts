/**
 * ScanCatalogService — `scan_column_state` domain service, the persistence
 * and refresh wiring of the federated scan catalog (M-DP.3c). The decision
 * logic is pure in scan-catalog.ts — this service is the thin adaptation:
 * read the fleet census from service_registry (the ratified projection
 * channel, never cross-schema peeks), diff, apply.
 *
 * Refresh contract:
 * - idempotent by construction (the diff produces zero actions when nothing
 *   changed) — safe to re-run at boot, on register broadcasts, on demand;
 * - self-healing: a partial failure re-applies at the next refresh, the
 *   soft-delete-aware natural-key unique index is the enforcement net
 *   against racing inserts;
 * - coverage honesty: bricks without the data_inventory axis (older sdk)
 *   are scan-invisible and never diffed — the dashboard computes the
 *   coverage gap comparing endpoints.entities vs endpoints.data_inventory
 *   (M-DP.6), the catalog never fabricates census data.
 */
import { DomainService, Filter, field } from "@primebrick/dal-pg";
import { logger, runWithSession, declareSystemJobs, retractSystemJobs, rearmSystemJobs } from "@primebrick/sdk";
import { ScanColumnStateEntity } from "../../domain/entities/scan_column_state_entity.js";
import { ServiceRegistryRefEntity } from "../../domain/entities/service_registry_ref_entity.js";
import { entityActor } from "../../db/entity-repo.js";
import { actorSession } from "../shared/actor-session.js";
import { scanColumnStateMeta } from "./scan-column-state.meta.js";
import {
  diffCensusForService,
  type CatalogAction,
  type CensusColumnFacts,
  type ScanCatalogRow,
} from "./scan-catalog.js";

export interface RefreshSummary {
  services_diffed: number;
  inserted: number;
  resolved: number;
  rewatched: number;
  retired: number;
  /** service codes skipped because they predate the census axis — the
   *  scan-coverage gap the dashboard surfaces honestly. */
  services_without_census: string[];
  /** trigger-sync outcome — entities whose scan trigger converged armed,
   *  entities retracted because every column reached a terminal state. */
  triggers_armed: number;
  triggers_retracted: number;
  /** the sync is best-effort: a chancellor outage never fails the refresh —
   *  the next sweep converges. The error is recorded, not thrown. */
  trigger_sync_error?: string;
}

interface RegistryCensusRow {
  code: string;
  is_enabled?: boolean;
  endpoints?: Record<string, unknown>;
}

export class ScanCatalogService extends DomainService<ScanColumnStateEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: ScanColumnStateEntity,
      actor: entityActor,
      list: {
        meta: scanColumnStateMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }

  /** The scan-cycle read port: live state rows for ONE service/entity pair,
   *  full graduation columns — the intake composes the scan plan from these
   *  and writes the outcomes back through the version-checked update path.
   *  Soft-deleted rows are excluded by the platform default (doctrine). */
  async scanStatesForEntity(serviceCode: string, entity: string): Promise<Record<string, unknown>[]> {
    const rows = await this.svc.query<Record<string, unknown>>(null, {
      filters: [
        Filter.fieldValue(field(ScanColumnStateEntity, "service_code" as never), "=", serviceCode),
        Filter.fieldValue(field(ScanColumnStateEntity, "entity" as never), "=", entity),
      ],
    });
    return rows;
  }

  /** Every live state row the catalog holds — fleet volumes are bounded by
   *  construction (services × entities × columns), never user-scale data. */
  private async listLiveStates(): Promise<(ScanCatalogRow & { version: bigint })[]> {
    // null projection = full row: the diff reads the minimal shape, the
    // apply needs version for the optimistic-concurrency write path
    const rows = await this.svc.query<Record<string, unknown>>(null);
    return rows.map((row) => ({
      uuid: String(row.uuid),
      service_code: String(row.service_code),
      entity: String(row.entity),
      column_name: String(row.column_name),
      status: row.status as ScanCatalogRow["status"],
      suspected_type: row.suspected_type == null ? null : String(row.suspected_type),
      evidence_grade: (row.evidence_grade == null ? null : String(row.evidence_grade)) as ScanCatalogRow["evidence_grade"],
      scan_rate: Number(row.scan_rate),
      version: typeof row.version === "bigint" ? row.version : BigInt(String(row.version)),
    }));
  }

  /** The fleet census read — service_registry through the ratified
   *  foreign-schema projection channel. */
  private async readFleetCensus(): Promise<RegistryCensusRow[]> {
    const rows = await this.svcFor(ServiceRegistryRefEntity as never).query<Record<string, unknown>>(null);
    return rows.map((row) => ({
      code: String(row.code),
      is_enabled: row.is_enabled !== false,
      endpoints: (row.endpoints ?? undefined) as Record<string, unknown> | undefined,
    }));
  }

  /** One full refresh pass: diff every censused service against the
   *  persisted states and apply the transitions. Machine actor — the audit
   *  trail records `system:bedivere`, never a human. */
  async refreshFromFleetCensus(): Promise<RefreshSummary> {
    return runWithSession(actorSession("system:bedivere"), async () => {
      const summary: RefreshSummary = {
        services_diffed: 0,
        inserted: 0,
        resolved: 0,
        rewatched: 0,
        retired: 0,
        services_without_census: [],
        triggers_armed: 0,
        triggers_retracted: 0,
      };

      const [registry, liveStates] = await Promise.all([this.readFleetCensus(), this.listLiveStates()]);

      // service_code dedup — scaled instances register one row per instance;
      // the census is service-level, the first row carrying the axis wins
      // (re-asserted identical at every registration by construction).
      const censusByService = new Map<string, { entity: string; columns: CensusColumnFacts[] }[]>();
      for (const row of registry) {
        if (censusByService.has(row.code)) continue;
        const inventory = row.endpoints?.["data_inventory"] as
          | { entities?: { entity: string; columns: CensusColumnFacts[] }[] }
          | undefined;
        if (!inventory || !Array.isArray(inventory.entities)) {
          if (!summary.services_without_census.includes(row.code)) {
            summary.services_without_census.push(row.code);
          }
          continue;
        }
        // mixed-instance fleets (lane + UAT of the same service): a row
        // carrying the axis absolves the service — the coverage report must
        // never brand censused services scan-invisible.
        const idx = summary.services_without_census.indexOf(row.code);
        if (idx >= 0) summary.services_without_census.splice(idx, 1);
        censusByService.set(row.code, inventory.entities);
      }

      const actions: CatalogAction[] = [];
      for (const [serviceCode, censusEntities] of censusByService) {
        const serviceStates = liveStates.filter((s) => s.service_code === serviceCode);
        actions.push(...diffCensusForService(serviceCode, censusEntities, serviceStates));
        summary.services_diffed += 1;
      }

      // services the registry no longer carries at all — full retirement,
      // soft by doctrine. A service whose row exists but lacks the census
      // axis is NEVER retired: it was never inventoried, there is nothing
      // to retire — and a transient axis loss must not destroy the states.
      const knownServices = new Set(registry.map((r) => r.code));
      const orphanServices = new Set(
        liveStates.map((s) => s.service_code).filter((code) => !knownServices.has(code)),
      );
      for (const orphan of orphanServices) {
        actions.push(
          ...diffCensusForService(orphan, [], liveStates.filter((s) => s.service_code === orphan)),
        );
      }

      const stateByUuid = new Map(liveStates.map((s) => [s.uuid, s]));
      for (const action of actions) {
        await this.applyAction(action, stateByUuid, summary);
      }

      if (actions.length > 0) {
        logger.info(
          `scan-catalog refresh: ${summary.inserted} inserted, ${summary.resolved} resolved, ` +
            `${summary.rewatched} rewatched, ${summary.retired} retired across ${summary.services_diffed} services`,
          { tags: ["data-protection"] },
        );
      }

      await this.syncScanTriggers(liveStates, summary);
      return summary;
    });
  }

  /**
   * Scan-trigger convergence — the lifecycle of `bedivere.scan.<service>.<entity>`
   * rows on chancellor (M-DP.5, fused into the catalog sweep by design: the
   * convergence IS the catalog's output). The semantics are the ratified
   * ones of the jobs machinery:
   *
   *   entity with any non-terminal column  → the trigger must be ARMED:
   *     rearm first (restore if previously retracted — the explicit inverse,
   *     exactly what the materialize never-resurrect guard prescribes),
   *     then declare (insert if never existed, drift-update the contract).
   *   entity whose columns are ALL terminal → RETRACT: canonical soft-delete,
   *     audit row + engine refresh — "spegniamo, mai distruggiamo". The
   *     rewatch path (protection lost, exemption removed) re-arms through
   *     this same sweep — the automatic revival is the same mechanism.
   *
   * Best-effort by posture: chancellor unreachable never fails the catalog
   * refresh — the next sweep converges, and the trigger physics degrades to
   * "scanning does not happen", never to corrupted state.
   *
   * Coverage-note ledgered: an entity whose columns ALL retire (hidden or
   * dropped) vanishes from this computation and its trigger is never
   * retracted — bounded leak: if the entity truly disappeared the events
   * stop flowing; if it merely went fully-hidden the intake degrades to a
   * cheap no-plan no-op. Closing it requires tracking armed state locally —
   * v1 accepts the note, the common terminal path is covered.
   */
  private async syncScanTriggers(
    liveStates: (ScanCatalogRow & { version: bigint })[],
    summary: RefreshSummary,
  ): Promise<void> {
    const TERMINAL = new Set(["resolved_protected", "resolved_optout", "resolved_exempt"]);
    const byEntity = new Map<string, { service: string; entity: string; anyLive: boolean }>();
    for (const row of liveStates) {
      const key = `${row.service_code}.${row.entity}`;
      const entry = byEntity.get(key) ?? { service: row.service_code, entity: row.entity, anyLive: false };
      if (!TERMINAL.has(row.status)) entry.anyLive = true;
      byEntity.set(key, entry);
    }

    const armedKeys: string[] = [];
    const armedDecls = [];
    const terminalKeys: string[] = [];
    for (const { service, entity, anyLive } of byEntity.values()) {
      const key = `scan.${service}.${entity}`;
      if (anyLive) {
        armedKeys.push(key);
        armedDecls.push({
          key,
          name: `Privacy scan: ${service}.${entity}`,
          event_subject: `events.${service}.${entity}.>`,
          target_subject: "bedivere.scan.intake",
          run_as: "system" as const,
        });
      } else {
        terminalKeys.push(key);
      }
    }

    try {
      if (terminalKeys.length > 0) {
        const results = await retractSystemJobs(terminalKeys, { timeoutMs: 3000 });
        summary.triggers_retracted = results.filter((r) => r.action === "retracted").length;
      }
      if (armedKeys.length > 0) {
        // rearm BEFORE declare — first-enable and re-enable converge through
        // the same pair (the sdk contract): a retracted row ignores the
        // declare (never-resurrect guard) and needs the explicit restore.
        await rearmSystemJobs(armedKeys, { timeoutMs: 3000 });
        const results = await declareSystemJobs(armedDecls, { timeoutMs: 5000 });
        summary.triggers_armed = results.filter((r) => r.action !== "skipped_deleted").length;
      }
    } catch (err) {
      summary.trigger_sync_error = err instanceof Error ? err.message : String(err);
      logger.warn(
        `scan-trigger sync degraded: ${summary.trigger_sync_error} — the next sweep converges`,
        { tags: ["data-protection"] },
      );
    }
  }

  private async applyAction(
    action: CatalogAction,
    stateByUuid: Map<string, ScanCatalogRow & { version: bigint }>,
    summary: RefreshSummary,
  ): Promise<void> {
    if (action.kind === "insert") {
      await this.create({
        service_code: action.service_code,
        entity: action.entity,
        column_name: action.column,
        status: action.init.status,
        suspected_type: action.init.suspected_type,
        evidence_grade: action.init.evidence_grade,
        scan_rate: 1,
        consecutive_clean: 0,
        writes_seen: 0,
        hits: 0,
      });
      summary.inserted += 1;
      return;
    }

    const existing = stateByUuid.get(action.uuid);
    if (!existing) return; // racing refresh already retired it — idempotency net

    if (action.kind === "resolve") {
      // suspicion facts STAY — they are the dimensional record of why the
      // column ever was a finding; the status alone says it is closed now.
      await this.update(action.uuid, { status: action.to, version: existing.version });
      summary.resolved += 1;
      return;
    }

    if (action.kind === "rewatch") {
      // fresh start on the same row — graduation evidence resets because the
      // declaration loss makes every prior clean scan meaningless; the audit
      // trail carries the full history, the row carries the present.
      await this.update(action.uuid, {
        status: action.init.status,
        suspected_type: action.init.suspected_type,
        evidence_grade: action.init.evidence_grade,
        scan_rate: 1,
        consecutive_clean: 0,
        writes_seen: 0,
        hits: 0,
        last_scan_at: null,
        version: existing.version,
      });
      summary.rewatched += 1;
      return;
    }

    if (action.kind === "retire") {
      // soft by doctrine — spegniamo, mai distruggiamo
      await this.delete(action.uuid, existing.version);
      summary.retired += 1;
    }
  }
}
