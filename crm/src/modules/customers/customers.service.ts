/**
 * CustomersService — the `customer` domain worker service.
 *
 * Extends `DomainService<CustomerEntity>` — THE canonical shape: the class
 * IS an `EntityService` (handed to the entity router unchanged), the generic
 * CRUD/list/stream/audit surface comes from the composed `this.svc`, and
 * per-entity variation lives ONLY in the config object below plus method
 * overrides that carry real domain rules.
 *
 * `customers_audit` exists (the entity declares `@AuditTrail`) so the default
 * `makeTableAuditPort(repo)` writer is correct — no `auditPort` override.
 * Display-name joins (`created_by_name`/`updated_by_name`/audit
 * `changed_by_display_name`) are the platform invariant wired inside
 * dal-pg (`public.user_profiles`), never configured here.
 *
 * NEVER reintroduce a hand-written CustomersDal/CustomersRepo: per-entity
 * variation belongs in the config object or in domain methods, not in
 * copied code.
 */

import { Filter, Project, field, DomainService, resolveDisplayTemplate, makeTableAuditPort, AuditAction, type DuplicateResult } from "@primebrick/dal-pg";
import { resolveChain, type AnonymizeResult } from "./anonymize-op.js";
import { CustomerEntity as CustomerEntityClass } from "../../domain/entities/customer_entity.js";
import { requireActor } from "@primebrick/sdk";

import { CustomerEntity } from "../../domain/entities/customer_entity.js";
import { CUSTOMER_DEFAULT_SORT } from "./list-config.js";
import { customerMeta } from "./customer.meta.js";

export class CustomersService extends DomainService<CustomerEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: CustomerEntity,
      actor: requireActor,
      display: resolveDisplayTemplate(customerMeta),
      list: {
        meta: customerMeta,
        defaultSort: CUSTOMER_DEFAULT_SORT,
        // Entity-specific shortcut param: ?status=ACTIVE|...
        extraFilters: (q) =>
          q.status
            ? [Filter.group([Filter.fieldValue(field(CustomerEntity, "status"), "=", q.status)], "AND")]
            : [],
      },
    });
  }

  /**
   * Duplicate is all-or-report: any per-row failure is surfaced as an
   * error (the router maps it to RFC 7807 500) instead of a silent
   * partial-success 200.
   */
  override async duplicate(uuids: string[]): Promise<DuplicateResult> {
    const result = await super.duplicate(uuids);
    if (result.errors.length > 0) {
      throw new Error(
        `${result.errors.length} of ${uuids.length} records could not be duplicated`,
      );
    }
    return result;
  }

  /**
   * The oblio (piece 9 ratified — pre-flight M7 consolidated section is the
   * authoritative contract): crypto-shredding of the customer's ownership
   * chain in ONE atomic transaction — key destruction + anonymized_at
   * stamping + ANONYMIZE audit rows commit together, so a crash mid-op can
   * never leave a half-shredded aggregate. Destruction is indiscriminate
   * per-row: the per-record key dying evaporates every secured value of the
   * row together, by construction. Idempotent: an already-erased customer is
   * a success no-op — the operator repeating the click must never see an
   * error for a state that is already correct.
   */
  async anonymize(customerUuid: string, actor: string): Promise<AnonymizeResult> {
    // The pre-read runs through the owning service handle — secured reads
    // absorb shredded values into absence, so a destroyed customer still
    // resolves its shell cleanly.
    const row = (await this.svc.find(
      [
        Project.field(field(CustomerEntityClass, "uuid" as never)),
        Project.field(field(CustomerEntityClass, "version" as never)),
        Project.field(field(CustomerEntityClass, "anonymized_at" as never)),
      ],
      {
        filters: [Filter.fieldValue(field(CustomerEntityClass, "uuid" as never), "=", customerUuid)],
        deletedRecords: "INCLUDED",
      },
    )) as unknown as { uuid: string; version: number; anonymized_at: Date | null } | null;
    if (!row) {
      const err = new Error(`customer ${customerUuid} not found`);
      (err as { code?: string }).code = "ANONYMIZE_TARGET_NOT_FOUND";
      throw err;
    }
    if (row.anonymized_at !== null) {
      return {
        anonymized: true,
        already_anonymized: true,
        anonymized_at: new Date(row.anonymized_at).toISOString(),
        chain_rows: 0,
      };
    }

    const outcome = await this.svc.transaction(async (txRepo) => {
      const stamp = new Date();

      // Chain resolution INSIDE the tx — one consistent snapshot for the
      // whole operation: a contact created mid-oblio can never slip past
      // the shredding. Metadata-derived from the ownership edges, soft
      // deleted rows included (the trash is not oblivion).
      const chain = await resolveChain(txRepo, customerUuid);

      // 1+2. key destruction + anonymized_at stamping — the platform
      //     primitive (piece 9 ratified: target-set-agnostic; the domain owns
      //     the chain and the tx boundary). Entity events buffer on the tx
      //     and drain post-COMMIT: propagation never precedes the durable
      //     write, and the local RAM index aligns synchronously in the drain.
      await txRepo.obliviateRows(
        [
          { entityClass: CustomerEntityClass, uuid: customerUuid },
          ...chain.map((m) => ({ entityClass: m.entityClass, uuid: m.uuid })),
        ],
        { actor },
      );

      // 3. ANONYMIZE audit rows — the fact survives, told as a terminal
      //    action (never UPDATE): who performed the oblio, when, on what.
      //    The historical secured values become unreadable in this same
      //    instant because the keys are already dead in this same
      //    transaction. The stamped version is the post-bump one (pre + 1),
      //    mirroring the ordinary write-path convention.
      const auditPort = makeTableAuditPort(txRepo);
      const writeAuditRow = async (tableName: string, uuid: string, preVersion: number) => {
        await auditPort.writeAudit({
          entityClassName: tableName,
          tableName,
          entityId: null,
          entityUuid: uuid,
          action: AuditAction.ANONYMIZE,
          changedAt: stamp,
          version: BigInt(preVersion) + 1n,
          changedBy: actor,
          delta: { anonymized_at: { old: null, new: stamp.toISOString() } },
        });
      };
      await writeAuditRow("customers", customerUuid, row.version);
      for (const member of chain) {
        await writeAuditRow(member.tableName, member.uuid, member.version);
      }

      return { stamp, chainRows: chain.length };
    });

    return {
      anonymized: true,
      already_anonymized: false,
      anonymized_at: outcome.stamp.toISOString(),
      chain_rows: outcome.chainRows,
    };
  }
}
