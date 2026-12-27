/**
 * PoliciesService — quota + retention governance for the drive
 * (S-QUOTA+RETENTION, feature-drive-file-explorer — ratifiche utente verbatim
 * 2026-12-20, BINDING):
 *
 *  QUOTA (F4 + D1=A): hard cap per DISCO. Resolution: a namespace override
 *  row wins; absent, PERSONAL namespaces (owner_user_uuid non-null) fall to
 *  the global default; ownerless platform namespaces are NEVER implicitly
 *  capped — machine pipelines are protected by construction. Accounting is
 *  live-query, never a counter (Q2 ratifica — sub-millisecond at dev scale;
 *  at production volumes this becomes a SQL SUM aggregate, ledgered).
 *
 *  RETENTION (verbatim + D2=C): one effective policy per object — the
 *  per-file override wins over the global default, never combined. shapes:
 *  off / by_count / by_date. The retention governs HISTORIC versions only —
 *  the current version is never counted, never purged.
 */
import { runWithSession } from "@primebrick/sdk";
import { DomainService, Filter, Project, field } from "@primebrick/dal-pg";
import { actorSession, entityActor } from "../db/entity-repo.js";
import { ObjectEntity } from "../domain/entities/object_entity.js";
import { ObjectVersionEntity } from "../domain/entities/object_version_entity.js";
import { RetentionPolicyEntity } from "../domain/entities/retention_policy_entity.js";
import { QuotaPolicyEntity } from "../domain/entities/quota_policy_entity.js";

export type RetentionPolicyRow = {
  uuid: string;
  object_uuid: string | null;
  shape: "off" | "by_count" | "by_date";
  keep_versions: number | null;
  keep_interval: string | null;
};

export type QuotaPolicyRow = {
  uuid: string;
  namespace_uuid: string | null;
  cap_bytes: bigint | number;
  warn_remaining_pct_notice: number | null;
  warn_remaining_pct_warning: number | null;
  warn_remaining_pct_critical: number | null;
  // R7.2 (D4): the per-disk upload size cap — admin governance riding the
  // same policy row. NULL = no disk-specific limit.
  max_upload_bytes?: bigint | number | null;
};

export type NamespaceUsage = {
  used_bytes: number;
  live_bytes: number;
  history_bytes: number;
};

export class PoliciesService extends DomainService<ObjectEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: ObjectEntity,
      actor: entityActor,
      list: { searchableKeys: [], filterableKeys: new Set(["uuid", "namespace_uuid"]) },
    });
  }

  /** Live-query accounting — the ratified convergence: whatever this sums is
   *  exactly what the user is paying for, so a purged version frees quota
   *  with zero counter synchronization. JS-side summation at personal scale
   *  (same ledgered caveat as the tree derivation — at volume this becomes
   *  one SQL SUM aggregate). */
  async usageForNamespace(namespaceUuid: string, actor: string): Promise<NamespaceUsage> {
    const objects = await runWithSession(actorSession(actor), () =>
      this.svc.query<{ uuid: string; current_version_uuid: string | null }>(null, {
        filters: [Filter.fieldValue(field(ObjectEntity, "namespace_uuid"), "=", namespaceUuid)],
      }),
    );
    const rows = (objects ?? []) as Array<{ uuid: string; current_version_uuid: string | null }>;
    if (rows.length === 0) return { used_bytes: 0, live_bytes: 0, history_bytes: 0 };
    const currentByObject = new Map(rows.map((r) => [r.uuid, r.current_version_uuid]));
    let used = 0;
    let live = 0;
    let history = 0;
    // per-object version scans keep the wire shape simple at personal scale
    for (const obj of rows) {
      const versions = await runWithSession(actorSession(actor), () =>
        this.svcFor(ObjectVersionEntity as never).query<{ uuid: string; size_bytes: bigint | number }>(null, {
          filters: [Filter.fieldValue(field(ObjectVersionEntity, "object_uuid"), "=", obj.uuid)],
        } as never),
      );
      for (const ver of (versions ?? []) as Array<{ uuid: string; size_bytes: bigint | number }>) {
        const size = Number(ver.size_bytes ?? 0);
        used += size;
        if (currentByObject.get(obj.uuid) === ver.uuid) live += size;
        else history += size;
      }
    }
    return { used_bytes: used, live_bytes: live, history_bytes: history };
  }

  /** The effective cap for a namespace — override wins, personal falls to
   *  the global default, platform ownerless stays uncapped. Returns null
   *  when uncapped; thresholds ride the global row. */
  async resolveQuota(namespaceUuid: string, namespaceOwnerUserUuid: string | null, actor: string): Promise<{ cap_bytes: number | null; policy: QuotaPolicyRow | null; globalRow: QuotaPolicyRow | null }> {
    const override = await runWithSession(actorSession(actor), () =>
      this.svcFor(QuotaPolicyEntity as never).find<QuotaPolicyRow>(null, {
        filters: [Filter.fieldValue(field(QuotaPolicyEntity, "namespace_uuid"), "=", namespaceUuid)],
        throwIfNotFound: false,
      }),
    );
    if (override) {
      return { cap_bytes: Number((override as QuotaPolicyRow).cap_bytes), policy: override as QuotaPolicyRow, globalRow: await this.globalQuotaRow(actor) };
    }
    const globalRow = await this.globalQuotaRow(actor);
    if (namespaceOwnerUserUuid != null && globalRow) {
      return { cap_bytes: Number(globalRow.cap_bytes), policy: globalRow, globalRow };
    }
    return { cap_bytes: null, policy: null, globalRow };
  }

  async globalQuotaRow(actor: string): Promise<QuotaPolicyRow | null> {
    // NULL-filtering through the DSL is not a contract surface — the table is
    // singleton-plus-overrides tiny by design, so the global row is picked
    // JS-side over the full live set.
    const rows = await runWithSession(actorSession(actor), () =>
      this.svcFor(QuotaPolicyEntity as never).query<QuotaPolicyRow>(null, {} as never),
    );
    return ((rows ?? []) as QuotaPolicyRow[]).find((r) => r.namespace_uuid == null) ?? null;
  }

  /** The effective retention policy for an object — per-file override wins,
   *  never combined with the default (D2=C ratifica). */
  async resolveRetention(objectUuid: string, actor: string): Promise<RetentionPolicyRow | null> {
    const override = await runWithSession(actorSession(actor), () =>
      this.svcFor(RetentionPolicyEntity as never).find<RetentionPolicyRow>(null, {
        filters: [Filter.fieldValue(field(RetentionPolicyEntity, "object_uuid"), "=", objectUuid)],
        throwIfNotFound: false,
      }),
    );
    if (override) return override as RetentionPolicyRow;
    return this.globalRetentionRow(actor);
  }

  async globalRetentionRow(actor: string): Promise<RetentionPolicyRow | null> {
    const rows = await runWithSession(actorSession(actor), () =>
      this.svcFor(RetentionPolicyEntity as never).query<RetentionPolicyRow>(null, {} as never),
    );
    return ((rows ?? []) as RetentionPolicyRow[]).find((r) => r.object_uuid == null) ?? null;
  }

  /** Warn level from the ratified remaining-percent thresholds: notice at
   *  10%, warning at 5%, critical at 1% remaining — configurable on the
   *  global row, the final block never configurable (F4). */
  warnLevel(usedBytes: number, capBytes: number, globalRow: QuotaPolicyRow | null): "none" | "notice" | "warning" | "critical" {
    if (capBytes <= 0) return "critical";
    const remainingPct = ((capBytes - usedBytes) / capBytes) * 100;
    const critical = globalRow?.warn_remaining_pct_critical ?? 1;
    const warning = globalRow?.warn_remaining_pct_warning ?? 5;
    const notice = globalRow?.warn_remaining_pct_notice ?? 10;
    if (remainingPct <= critical) return "critical";
    if (remainingPct <= warning) return "warning";
    if (remainingPct <= notice) return "notice";
    return "none";
  }
}

/** Singleton — construction does no I/O (lazy DAL resolution by doctrine). */
export const policiesService = new PoliciesService();
