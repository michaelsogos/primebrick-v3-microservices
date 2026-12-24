/**
 * rules.service — `notification_rule` domain service on `DomainService`.
 * Transport-free; consumed by the entity router.
 *
 * THE CASCADE lives here (ratified design): the rule row lifecycle IS the
 * trigger arming lifecycle, same action cascading both ways —
 *   create  → arm   (materialize the keyed trigger)
 *   update  → re-arm (delta-only reconcile of the code-owned contract)
 *   delete  → disarm (the cascade soft-deletes BOTH rows)
 *   restore → rearm + converge (the explicit owner-driven inverse — never
 *             the code-driven resurrection the materialize guard refuses)
 *
 * Cascade posture: after-commit best-effort with loud error logging. The
 * cross-service write can never join the row transaction (NATS is not
 * transactional with postgres), so the honest failure mode is a logged
 * divergence the next rule save converges — never a silent one.
 */
import { DomainService, Filter, field, type Repository } from "@primebrick/dal-pg";
import { logger } from "@primebrick/sdk";
import { entityActor } from "../../db/entity-repo.js";
import { NotificationRuleEntity } from "../../domain/entities/notification_rule_entity.js";
import { notificationRuleMeta } from "./notification-rule.meta.js";
import { armRule, disarmRule, rearmRule } from "./arming.js";

function cascadeError(op: string, uuid: unknown, error: unknown): void {
  logger.error(`notification rule ${op} cascade failed for ${String(uuid)} — the trigger row diverges until the next save converges it`, {
    tags: ["herald-rules"],
    error,
  });
}

export class NotificationRulesService extends DomainService<NotificationRuleEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: NotificationRuleEntity,
      actor: entityActor,
      auditPort: { writeAudit: async () => ({ key: 0n, changed_at: new Date(0) }) },
      list: {
        meta: notificationRuleMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
      },
    });
  }

  /** Reconcile-anchor lookup — deleted rows INCLUDED by contract: a
   *  soft-deleted product rule is user disablement, the tombstone the
   *  boot reconcile must see to never resurrect. */
  async findBySystemKey(key: string): Promise<(NotificationRuleEntity & Record<string, unknown>) | null> {
    return (await this.svc.find(null, {
      filters: [Filter.fieldValue(field(NotificationRuleEntity, "system_key"), "=", key)],
      deletedRecords: "INCLUDED",
      throwIfNotFound: false,
    })) as (NotificationRuleEntity & Record<string, unknown>) | null;
  }

  /** Every live rule — the rearm-sweep input (rearm-sweep.ts): the pass
   *  that re-converges rule triggers onto the jobs control plane after an
   *  engine re-genesis, when no rule write is in flight to re-arm them. */
  async listAllLive(): Promise<(NotificationRuleEntity & Record<string, unknown>)[]> {
    // paginated exhaustively — the dal ceiling is 250 rows/page; a sweep input
    // must be complete by construction, never truncated by a guess.
    const out: (NotificationRuleEntity & Record<string, unknown>)[] = [];
    for (let page = 1; ; page++) {
      const r = await this.svc.list({ page, page_size: 250 });
      out.push(...(r.rows as unknown as (NotificationRuleEntity & Record<string, unknown>)[]));
      if (r.rows.length < 250) return out;
    }
  }

  override async create(body: Record<string, unknown>, tx?: Repository) {
    const row = await super.create(body, tx);
    try {
      await armRule(row as unknown as Record<string, unknown>);
    } catch (error) {
      cascadeError("create→arm", (row as Record<string, unknown>).uuid, error);
    }
    return row;
  }

  override async update(uuid: string, body: Record<string, unknown> & { version: bigint }, tx?: Repository) {
    const row = await super.update(uuid, body, tx);
    try {
      await armRule(row as unknown as Record<string, unknown>);
    } catch (error) {
      cascadeError("update→re-arm", uuid, error);
    }
    return row;
  }

  override async delete(uuid: string, version: bigint, reasons?: Record<string, string>) {
    const row = await super.delete(uuid, version, reasons);
    try {
      await disarmRule(uuid);
    } catch (error) {
      cascadeError("delete→disarm", uuid, error);
    }
    return row;
  }

  override async restore(uuid: string, version: bigint, reasons?: Record<string, string>) {
    const row = await super.restore(uuid, version, reasons);
    try {
      await rearmRule(row as unknown as Record<string, unknown>);
    } catch (error) {
      cascadeError("restore→rearm", uuid, error);
    }
    return row;
  }
}
