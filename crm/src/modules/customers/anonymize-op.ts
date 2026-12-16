/**
 * anonymize-op — types and pure chain-resolution helpers for the customer
 * oblio (piece 9 ratified; the pre-flight M7 consolidated section in the FLE
 * plan is the authoritative contract source). The operation itself lives as
 * `CustomersService.anonymize` — data access is architecturally confined to
 * DomainService methods (`this.svc`/`this.svcFor`), never standalone modules.
 *
 * THE OPERATION, end-user framed: an operator with `customer.anonymize.single`
 * and step-up MFA confirms the oblivion on a customer. From that instant the
 * person's data stops existing PHYSICALLY — not hidden, not masked:
 * mathematically unreadable for anyone, forever, including backup and audit
 * history. The row remains as a business shell (code, display_name, status —
 * invoices must still resolve) with `anonymized_at` stamped.
 *
 * The chain is METADATA-DERIVED, never hardcoded: the aggregate members are
 * the entities whose meta carries `@OwnershipEdge("customer")` on the FK
 * column — today customer_contact + local_address. Consents and accounts stay
 * out by construction (they declare no edge — legal-proof and business data
 * respectively). Soft-deleted rows are included: the trash is not oblivion.
 */

import {
  Filter,
  Project,
  field,
  getEntityPersistenceMeta,
  type EntityClass,
  type Repository,
} from "@primebrick/dal-pg";
import { CustomerContactEntity } from "../../domain/entities/customer_contact_entity.js";
import { LocalAddressEntity } from "../../domain/entities/local_address_entity.js";

/** The universe of CRM aggregate-member candidates — chain MEMBERSHIP is
 *  derived from the decorator facts, never from this list: an entity enters
 *  the chain only if its meta declares the ownership edge on the customer. */
export const AGGREGATE_CANDIDATES: EntityClass[] = [CustomerContactEntity, LocalAddressEntity];

export interface ChainMember {
  entityClass: EntityClass;
  tableName: string;
  uuid: string;
  version: number;
}

export interface AnonymizeResult {
  anonymized: boolean;
  already_anonymized: boolean;
  anonymized_at: string | null;
  chain_rows: number;
}

interface ChainEntityDecl {
  entityClass: EntityClass;
  tableName: string;
  edgePropertyKey: string;
}

/** Metadata-derived chain declaration: for every candidate, the FK column
 *  carrying `@OwnershipEdge("customer")`. Entities without the edge are
 *  outside the chain by construction — never an error, never a guess. */
export function chainDeclarations(): ChainEntityDecl[] {
  const decls: ChainEntityDecl[] = [];
  for (const entityClass of AGGREGATE_CANDIDATES) {
    const meta = getEntityPersistenceMeta(entityClass);
    const edgeColumn = Object.values(meta.columns).find(
      (c) => (c as { ownershipEdge?: string }).ownershipEdge === "customer",
    );
    if (!edgeColumn) continue;
    decls.push({
      entityClass,
      tableName: meta.tableName,
      edgePropertyKey: edgeColumn.propertyKey,
    });
  }
  return decls;
}

/** Resolve the full oblivion chain for a customer root — every row of every
 *  edge-declaring entity whose FK points at the root, INCLUDING soft-deleted
 *  rows (the trash is not oblivion). Runs on the transaction-scoped
 *  Repository: one consistent snapshot for the whole operation. */
export async function resolveChain(
  txRepo: Repository,
  customerUuid: string,
): Promise<ChainMember[]> {
  const members: ChainMember[] = [];
  for (const decl of chainDeclarations()) {
    const rows = (await txRepo.findAll(
      decl.entityClass as never,
      [
        Project.field(field(decl.entityClass as never, "uuid" as never)),
        Project.field(field(decl.entityClass as never, "version" as never)),
      ],
      {
        filters: [Filter.fieldValue(field(decl.entityClass as never, decl.edgePropertyKey as never), "=", customerUuid)],
        deletedRecords: "INCLUDED",
      },
    )) as unknown as Array<{ uuid: string; version: number }>;
    for (const row of rows) {
      members.push({ entityClass: decl.entityClass, tableName: decl.tableName, uuid: row.uuid, version: row.version });
    }
  }
  return members;
}
