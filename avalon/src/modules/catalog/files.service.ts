/**
 * files.service — the canonical user-facing FILE entity service (drivex
 * lane, slice S — plan toc-drive-explorer-arc-rebuild §2/§27).
 *
 * The file entity is a bytepath projection over avalon.objects: the same
 * table the admin `object` entity serves, scoped to the caller's PERSONAL
 * NAMESPACE and stripped of folder markers. This service is the anti-fork:
 * every list/get/delete/restore travels the machine's canonical wire
 * contract (sorting on calculated columns, real pagination, translated
 * filters, deleted_records lifecycle) — the only domain residue is the
 * SCOPE, enforced here as forced predicates that compose AND-wise outside
 * the client filter bundle (the machine's own ownership-filter pattern,
 * entity-service.ts:1528), so a crafted OR connector can never widen it.
 *
 * Scope semantics (TIC closure, plan §27): namespace-scoped, never
 * owner-scoped — the namespace owner carries implicit full rights over the
 * whole disk (S-GRANTS doctrine, files-browser.ts). Foreign rows answer
 * NotFoundError on every single-row op: existence is never leaked through
 * a 403 (same contract as the machine's assertOwnershipWrite).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import {
  DomainService,
  Filter,
  Project,
  field,
  getEntityPersistenceMeta,
  NotFoundError,
  type BulkItem,
  type EntityGetOptions,
  type EntityListQuery,
  type EntityListResult,
  type FilterExpr,
} from "@primebrick/dal-pg";
import { entityActor } from "../../db/entity-repo.js";
import { NamespaceEntity, ObjectEntity } from "../../domain/entities/registry.js";
import { fileMeta } from "./metas.js";

type FileRow = ObjectEntity & Record<string, unknown>;

/** The qualified base-table ref — the SAME rendering the query builder
 *  substitutes for `{self}` (query-builder.ts:92). Derived from the entity
 *  meta, never restated: a table rename in the decorator follows automatically. */
const objectsPersistence = getEntityPersistenceMeta(ObjectEntity);
const OBJECTS_REF = `"${objectsPersistence.tableSchema}"."${objectsPersistence.tableName}"`;

/** Folder markers are storage machinery, never files: the metadata flag is
 *  the semantic truth (a real file CAN be legitimately named `.folder` —
 *  key-shape matching would silently swallow it). jsonb extraction has no
 *  field-ref rendering, so the expr carries the qualified ref explicitly —
 *  the builder never aliases the base table, the reference is stable. */
function markerExclusion(): FilterExpr {
  return Filter.expr(
    { sql: `COALESCE(${OBJECTS_REF}."metadata"->>'folder_marker', 'false')` },
    "=",
    { sql: "?", params: ["false"] },
  );
}

/** extraFilters is SYNCHRONOUS by machine contract while the namespace
 *  resolution is async (one indexed lookup) — the resolved scope travels
 *  through ALS: the operation override resolves, then runs the machine
 *  inside the scope context. Module-level singleton: concurrent requests
 *  never share a store (ALS isolation is per async-context). */
const scopeAls = new AsyncLocalStorage<{ ns: string | null }>();

function scopeFilters(): FilterExpr[] {
  const store = scopeAls.getStore();
  if (!store?.ns) {
    // fail-closed: no resolvable scope means the honest empty answer,
    // never an unscoped list — the file surface is per-user by definition.
    return [Filter.raw("1", "=", "0")];
  }
  return [
    Filter.fieldValue(field(ObjectEntity, "namespace_uuid" as never), "=", store.ns),
    markerExclusion(),
  ];
}

function notFound(): NotFoundError {
  // the exact machine contract (assertOwnershipWrite): missing and foreign
  // rows are indistinguishable — existence never leaks.
  return new NotFoundError("The requested ObjectEntity could not be found");
}

export class FilesService extends DomainService<FileRow> {
  constructor() {
    super({
      entity: ObjectEntity,
      actor: entityActor,
      list: {
        meta: fileMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
        extraFilters: scopeFilters,
      },
    });
  }

  /** The caller's personal namespace uuid, or null when the caller is not
   *  a person (system/service actors) or never touched the drive. READ-ONLY:
   *  a read path never provisions — JIT birth belongs to the upload action
   *  alone (an empty list is the honest answer for a driveless user). The
   *  lookup IS the actor validation: `system`/`system:<code>` strings match
   *  no owner_user_uuid, so no shape-parsing is needed or wanted. */
  private async resolvePersonalNamespace(): Promise<string | null> {
    let actor: string;
    try {
      actor = entityActor();
    } catch {
      return null; // no session — internal path; the file surface is user-facing only
    }
    const ns = await this.svcFor(NamespaceEntity as never).find<{ uuid: string }>(
      [Project.field(field(NamespaceEntity, "uuid" as never))],
      {
        filters: [Filter.fieldValue(field(NamespaceEntity, "owner_user_uuid" as never), "=", actor)],
        throwIfNotFound: false,
      },
    );
    return ns?.uuid ?? null;
  }

  /** Scope pre-check for single-row and batch write/read ops: every uuid
   *  must resolve inside the caller's namespace as a non-marker row. One
   *  foreign or missing uuid rejects the WHOLE operation before any write —
   *  batch atomicity by construction (T9). No TOCTOU window by construction:
   *  namespace_uuid and the marker flag are immutable after row birth, so
   *  the pre-read can never go stale (the machine's ownership doctrine). */
  private async assertInScope(uuids: string[]): Promise<void> {
    const ns = await this.resolvePersonalNamespace();
    if (!ns) throw notFound();
    const rows = await this.query<{ uuid: string }>(
      [Project.field(field(ObjectEntity, "uuid" as never))],
      {
        filters: [
          Filter.fieldValue(field(ObjectEntity, "uuid" as never), "IN", uuids),
          Filter.fieldValue(field(ObjectEntity, "namespace_uuid" as never), "=", ns),
          markerExclusion(),
        ],
        deletedRecords: "INCLUDED", // restore/delete must reach soft-deleted rows too
      },
    );
    if (rows.length !== new Set(uuids).size) throw notFound();
  }

  override async list(query: EntityListQuery): Promise<EntityListResult<FileRow>> {
    const ns = await this.resolvePersonalNamespace();
    return scopeAls.run({ ns }, () => super.list(query));
  }

  override get(uuid: string, options?: EntityGetOptions & { throwIfNotFound?: true }): Promise<FileRow>;
  override get(uuid: string, options: EntityGetOptions & { throwIfNotFound: false }): Promise<FileRow | null>;
  override async get(uuid: string, options?: EntityGetOptions): Promise<FileRow | null> {
    await this.assertInScope([uuid]);
    return super.get(uuid, options as never);
  }

  override async delete(uuid: string, version: bigint, reasons?: Record<string, string>): Promise<FileRow> {
    await this.assertInScope([uuid]);
    return super.delete(uuid, version, reasons);
  }

  override async restore(uuid: string, version: bigint, reasons?: Record<string, string>): Promise<FileRow> {
    await this.assertInScope([uuid]);
    return super.restore(uuid, version, reasons);
  }

  override async bulkDelete(items: BulkItem[], reasons?: Record<string, string>): Promise<unknown> {
    await this.assertInScope(items.map((i) => i.uuid));
    return super.bulkDelete(items, reasons);
  }

  override async bulkRestore(items: BulkItem[], reasons?: Record<string, string>): Promise<unknown> {
    await this.assertInScope(items.map((i) => i.uuid));
    return super.bulkRestore(items, reasons);
  }
}
