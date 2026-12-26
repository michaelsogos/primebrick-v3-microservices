/**
 * entity-router — canonical CRUD router factory for `/api/v1/entities/{name}`.
 *
 * Emits the standard route table via `registerRoutes` on a protected router:
 * every route carries an explicit `rbacHandler` permission and the mandatory
 * middleware chain (uuid/body/query validation, translations permission,
 * version query, `runEntityWrite` transaction wrapper). Those guarantees are
 * NOT overridable — `handlers.<action>` replaces ONLY the handler body (the
 * "between try and catch"), never the chain around it.
 *
 * Standard actions and their defaults:
 *   meta         GET  /meta                          -> assembleMeta + derived actions
 *   list         GET  /list      [validateQuery]     -> service.list(req.query)
 *   export       GET  /export    [validateQuery]     -> service.export(req.query, res)  (streaming)
 *   create       POST /          [validateBody]      -> runEntityWrite -> service.create(entity, tx) -> 201 entity
 *   duplicate    POST /duplicate [validateBody]      -> service.duplicate(body.uuids)   (Clonable-gated)
 *   bulkDelete   POST /bulk-delete   [validateBody]  -> service.bulkDelete(body.items)
 *   bulkRestore  POST /bulk-restore  [validateBody]  -> service.bulkRestore(body.items)
 *   get          GET  /:uuid     [uuid]              -> service.get(uuid)
 *   update       PUT  /:uuid     [uuid, validateBody]-> runEntityWrite -> service.update(uuid, entity, tx)
 *   delete       DEL  /:uuid     [uuid]              -> service.delete(uuid, requireVersionQuery)  (soft)
 *   purge        DEL  /:uuid/purge [uuid]            -> service.purge(uuid, requireVersionQuery)   (hard, opt-in)
 *   restore      POST /:uuid/restore [uuid]          -> service.restore(uuid, requireVersionQuery)
 *   audit        GET  /:uuid/audit [uuid, validateQuery] -> service.audit(uuid, page, limit)
 *   audit-actors GET  /audit-actors                -> service.auditActors() (iff implemented; `list` permission)
 *
 * An action is registered iff `permissions.<action>` is present — declaring
 * the permission declares the route. Non-CRUD / RPC endpoints (e.g.
 * `/api/v1/auth/users` lifecycle) do NOT belong here; use `extraRoutes` for
 * standard-path extras (check-availability) — they register before `:uuid`.
 *
 * Delete semantics are capability-driven, same model:
 *   - `permissions.delete` → soft delete on `DELETE /:uuid`
 *   - `permissions.purge`  → hard delete on `DELETE /:uuid/purge`
 * Declare `purge` WITHOUT `delete` for hard-delete-only entities
 * (e.g. role_mapping): `DELETE /:uuid` is simply never registered → 404.
 * Declare both when the entity supports soft delete AND explicit permanent
 * removal. Both take the caller-observed `?version=` concurrency guard.
 * The FE derives the CTA/endpoint automatically from `meta.actions`
 * (`delete.single` vs `purge.single`) — nothing per page.
 */

import type { IRouter, RequestHandler } from "express";
import { z } from "zod";

import { makeProtectedRouter } from "./protected-router.js";
import { registerRoutes, type RouteDef } from "./define-route.js";
import { asyncHandler } from "./async-handler.js";
import { validateBody, validateQuery, zBoundedInt } from "./validation.js";
import { ValidationError } from "./api-errors.js";
import { rbacHandler } from "../modules/auth/rbac.middleware.js";
import { entityCrudSpec, validateCheckExistsFilters, deriveCheckExistsGroups, type Permission } from "@primebrick/sdk";
import { isClonableEntity, hasAuditTrail } from "@primebrick/dal-pg";
import { registerEntityName } from "../db/entity-name-registry.js";
import type { EntityMeta } from "./entity-meta.types.js";
import { assembleMeta } from "./meta-assembler.js";
import { deriveEntityActions, type ExtraActionScan } from "./entity-actions.js";
import {
  assertTranslationsPermission,
  runEntityWrite,
  requireVersionQuery,
  entityFieldsBody,
  type PendingTranslation,
} from "./entity-write.js";
import type { EntityService } from "./entity-service.js";

export type EntityAction =
  | "meta"
  | "list"
  | "create"
  | "duplicate"
  | "bulkDelete"
  | "bulkRestore"
  | "bulkUpdate"
  | "get"
  | "update"
  | "delete"
  | "purge"
  | "restore"
  | "audit";

const UuidParamSchema = z.object({ uuid: z.string().uuid() });

export const validateUuidParam: RequestHandler = (req, _res, next) => {
  const r = UuidParamSchema.safeParse(req.params);
  if (!r.success) {
    throw new ValidationError("Request validation failed", { internal_code: "VALIDATION_ERROR" });
  }
  req.params = r.data;
  next();
};

// `version` rides the ext-json wire as bigint (every JSON integer hydrates
// bigint) — z.number() here 400s every real request. zBoundedInt accepts
// both wire forms and normalizes UP to bigint, the domain type the bulk
// handlers already declare (`version: bigint` in bulkUpdate below).
const BulkItemsSchema = z.object({
  items: z
    .array(z.object({ uuid: z.string().uuid(), version: zBoundedInt(1, Number.MAX_SAFE_INTEGER) }))
    .min(1)
    .max(100),
});

/** Default `POST /duplicate` payload — `{ uuids: string[] }`. Entities may
 *  provide a stricter schema via `schemas.duplicateBody`. */
const DefaultDuplicateBodySchema = z.object({
  uuids: z.array(z.string().uuid()).min(1).max(100),
});

/**
 * Compile-time CRUD contract (Part E): `service` is `S & Partial<EntityService
 * <TEntity>>` — any method that overlaps a canonical action name (`create`,
 * `update`, `delete`, `restore`, `purge`, `list`, `get`, …) MUST satisfy the
 * `EntityService` signature, i.e. write ops return the entity produced by the
 * DAL `RETURNING` clause. Returning `{ uuid }` or `{ success: true }` under a
 * canonical name is a compile error, not a convention violation.
 * Custom-named methods (e.g. role_mapping's `deleteRoleByUuid`) stay free via
 * `methods` remapping, but their handler is still expected to `res.json` the
 * entity.
 */
export interface EntityRouterConfig<TEntity = unknown, S extends object = object> {
  /** Entity URL segment, e.g. "customer" -> /api/v1/entities/customer/* */
  entityName: string;
  /** Entity class — the capability source: meta assembly (auditable/
   *  collaboration flags) and `Clonable` derivation for `/duplicate`. */
  entity: new () => unknown;
  /** Static entity meta object (e.g. customerMeta). */
  meta: EntityMeta;
  /** Extra routers scanned for entity ops outside the canonical prefix. */
  metaExtraScans?: ExtraActionScan[];

  service: S & Partial<EntityService<TEntity>>;

  /** Permission per action — presence registers the route. */
  permissions: Partial<Record<EntityAction, Permission[]>>;

  /** Schemas driving the mandatory validation middlewares. */
  schemas: {
    listQuery?: z.ZodTypeAny;
    createBody?: z.ZodTypeAny;
    updateBody?: z.ZodTypeAny;
    auditQuery?: z.ZodTypeAny;
    duplicateBody?: z.ZodTypeAny;
  };

  /** Service method names per action (defaults: same as action name). Must be keys of `S`. */
  methods?: Partial<Record<EntityAction, keyof S & string>>;

  hooks?: {
    /** Post-write cache invalidation / side effects (inside runEntityWrite). */
    afterWrite?: () => void | Promise<void>;
    /** Extra middlewares per action (e.g. MFA step-up on delete). */
    actionMiddlewares?: Partial<Record<EntityAction, RequestHandler[]>>;
  };

  /** Override an action's handler body; the mandatory chain still applies. */
  handlers?: Partial<Record<EntityAction, RequestHandler>>;

  /** Additional routes registered AFTER literal routes, BEFORE :uuid routes. */
  extraRoutes?: RouteDef[];
}

export function makeEntityRouter<TEntity, S extends object>(
  config: EntityRouterConfig<TEntity, S>,
): IRouter {
  const router = makeProtectedRouter();
  const service = config.service;
  const base = `/api/v1/entities/${config.entityName}`;
  // Link the entity class to its API name so the audit port can publish
  // collaboration markers under the API namespace (not the physical table).
  registerEntityName(config.entity, config.entityName, config.meta);

  // Capability is a class fact, never authored: `/duplicate` exists iff the
  // entity uses the Clonable mixin — there is no flag and no override (the
  // US SDK router derives the same gate from `service.clonable`). A stale
  // `duplicate` field or any duplicate-scoped config on a non-clonable
  // entity is dead code → construction error, not silent no-op.
  const clonable = isClonableEntity(config.entity as Parameters<typeof isClonableEntity>[0]);
  if ((config as { duplicate?: unknown }).duplicate !== undefined) {
    throw new Error(
      `entity-router[${config.entityName}]: 'duplicate' is not a config field — ` +
        `clonability derives from the entity class (Clonable mixin)`,
    );
  }
  if (!clonable) {
    const deadKeys = [
      config.permissions.duplicate && "permissions.duplicate",
      config.schemas.duplicateBody && "schemas.duplicateBody",
      config.methods?.duplicate && "methods.duplicate",
      config.handlers?.duplicate && "handlers.duplicate",
      config.hooks?.actionMiddlewares?.duplicate && "hooks.actionMiddlewares.duplicate",
    ].filter(Boolean);
    if (deadKeys.length) {
      throw new Error(
        `entity-router[${config.entityName}]: ${deadKeys.join(", ")} configured but the entity is not clonable — ` +
          `add the Clonable mixin to the entity class (or remove the duplicate config)`,
      );
    }
  }
  const method = (a: EntityAction) => (config.methods?.[a] ?? a) as keyof S & string;
  const call = (a: EntityAction, ...args: unknown[]) =>
    (service as Record<string, (...x: unknown[]) => Promise<unknown>>)[method(a)](...args);

  const afterWrite = config.hooks?.afterWrite
    ? async () => { await config.hooks!.afterWrite!(); }
    : undefined;
  const extraMw = (a: EntityAction) => config.hooks?.actionMiddlewares?.[a] ?? [];

  const defaults: Record<EntityAction, RequestHandler> = {
    meta: (_req, res) => {
      res.json({
        ...assembleMeta(config.meta, config.entity),
        actions: deriveEntityActions(router, config.entityName, config.meta.actions_overrides, config.metaExtraScans),
      });
    },
    list: asyncHandler(async (req, res) => {
      res.json(await call("list", req.query));
    }),
    create: asyncHandler(async (req, res) => {
      const body = req.body as { entity: unknown; translations?: PendingTranslation[] };
      assertTranslationsPermission(req, body.translations);
      const created = await runEntityWrite(
        body.translations,
        (tx) => call("create", body.entity, tx),
        afterWrite,
      );
      res.status(201).json(created);
    }),
    duplicate: asyncHandler(async (req, res) => {
      const body = req.body as { uuids: string[] };
      res.json(await call("duplicate", body.uuids));
    }),
    bulkDelete: asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof BulkItemsSchema>;
      res.json(await call("bulkDelete", body.items));
    }),
    bulkRestore: asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof BulkItemsSchema>;
      res.json(await call("bulkRestore", body.items));
    }),
    bulkUpdate: asyncHandler(async (req, res) => {
      const body = req.body as { items: Array<{ uuid: string; version: bigint }>; set: Record<string, unknown> };
      res.json(await call("bulkUpdate", body.items.map((i) => ({ ...i, ...body.set }))));
    }),
    get: asyncHandler(async (req, res) => {
      res.json(await call("get", req.params.uuid));
    }),
    update: asyncHandler(async (req, res) => {
      const body = req.body as { entity: unknown; translations?: PendingTranslation[] };
      assertTranslationsPermission(req, body.translations);
      const updated = await runEntityWrite(
        body.translations,
        (tx) => call("update", req.params.uuid, body.entity, tx),
        afterWrite,
      );
      res.json(updated);
    }),
    delete: asyncHandler(async (req, res) => {
      res.json(await call("delete", req.params.uuid, requireVersionQuery(req)));
    }),
    purge: asyncHandler(async (req, res) => {
      res.json(await call("purge", req.params.uuid, requireVersionQuery(req)));
    }),
    restore: asyncHandler(async (req, res) => {
      res.json(await call("restore", req.params.uuid, requireVersionQuery(req)));
    }),
    audit: asyncHandler(async (req, res) => {
      const { page, limit } = req.query as unknown as { page: number; limit: number };
      res.json(await call("audit", req.params.uuid, page, limit));
    }),
  };

  const handler = (a: EntityAction) => config.handlers?.[a] ?? defaults[a];
  const perms = (a: EntityAction) => {
    let p = config.permissions[a];
    // `/duplicate` registers iff the entity class is Clonable — the
    // conventional `<entity>.duplicate.bulk` permission applies unless an
    // explicit grant is authored (access config, not capability).
    if (a === "duplicate") {
      if (!clonable) return undefined;
      p ??= [`${config.entityName}.duplicate.bulk` as Permission];
    }
    return p ? rbacHandler(p) : undefined;
  };

  const literalDefs: RouteDef[] = [];
  const paramDefs: RouteDef[] = [];
  const push = (defs: RouteDef[], action: EntityAction, def: Omit<RouteDef, "permission" | "handler">) => {
    const permission = perms(action);
    if (!permission) return;
    defs.push({ permission, handler: handler(action), ...def });
  };

  // Meta-derived field validation is the DEFAULT for entity writes — the
  // same core `checkEntityFields` the form and the US routers run. A
  // route may still pass a stricter hand-authored schema; `config.meta`
  // (static columns) supplies the value rules on present fields.
  const createBody = config.schemas.createBody ?? entityFieldsBody(config.meta);
  const updateBody = config.schemas.updateBody ?? entityFieldsBody(config.meta, { partial: true });

  push(literalDefs, "meta", { method: "get", path: `${base}/meta` });
  push(literalDefs, "list", {
    method: "get",
    path: `${base}/list`,
    middlewares: [...(config.schemas.listQuery ? [validateQuery(config.schemas.listQuery)] : []), ...extraMw("list")],
  });
  push(literalDefs, "create", {
    method: "post",
    path: base,
    middlewares: [validateBody(createBody), ...extraMw("create")],
  });
  push(literalDefs, "duplicate", {
    method: "post",
    path: `${base}/duplicate`,
    middlewares: [validateBody(config.schemas.duplicateBody ?? DefaultDuplicateBodySchema), ...extraMw("duplicate")],
  });
  push(literalDefs, "bulkDelete", {
    method: "post",
    path: `${base}/bulk-delete`,
    middlewares: [validateBody(BulkItemsSchema), ...extraMw("bulkDelete")],
  });
  push(literalDefs, "bulkRestore", {
    method: "post",
    path: `${base}/bulk-restore`,
    middlewares: [validateBody(BulkItemsSchema), ...extraMw("bulkRestore")],
  });
  push(literalDefs, "bulkUpdate", {
    method: "post",
    path: `${base}/bulk-update`,
    // `set` is validated by the SAME meta-derived partial schema single
    // update uses — audited/immutable/non-column keys fail here, values
    // too (max_length, format, options …).
    middlewares: [validateBody(z.object({ items: BulkItemsSchema.shape.items, set: updateBody })), ...extraMw("bulkUpdate")],
  });

  push(paramDefs, "get", { method: "get", path: `${base}/:uuid`, middlewares: [validateUuidParam, ...extraMw("get")] });
  push(paramDefs, "update", {
    method: "put",
    path: `${base}/:uuid`,
    middlewares: [validateUuidParam, validateBody(updateBody), ...extraMw("update")],
  });
  push(paramDefs, "purge", {
    method: "delete",
    path: `${base}/:uuid/purge`,
    middlewares: [validateUuidParam, ...extraMw("purge")],
  });
  push(paramDefs, "delete", {
    method: "delete",
    path: `${base}/:uuid`,
    middlewares: [validateUuidParam, ...extraMw("delete")],
  });
  push(paramDefs, "restore", {
    method: "post",
    path: `${base}/:uuid/restore`,
    middlewares: [validateUuidParam, ...extraMw("restore")],
  });
  push(paramDefs, "audit", {
    method: "get",
    path: `${base}/:uuid/audit`,
    middlewares: [validateUuidParam, ...(config.schemas.auditQuery ? [validateQuery(config.schemas.auditQuery)] : []), ...extraMw("audit")],
  });

  // check-exists — the derived unique-probe route: answers `{ available }`
  // for a prospective row's unique-group values. Derivation (never
  // declaration): registers iff the service exposes `checkExists` AND
  // served meta carries at least one `uniques` group (dal-pg projection).
  // Gated on the `list` permission — the probe is a filtered read over the
  // same surface. Validation is exact-match against one group's field set
  // (fail closed — the shared SDK contract); the only extra filter allowed
  // is the uid `!=` self-exclusion of update surfaces.
  // Literal route — must register BEFORE the `:uuid` params (registerRoutes
  // orders literalDefs first).
  if (
    config.permissions.list &&
    typeof (service as { checkExists?: unknown }).checkExists === "function" &&
    deriveCheckExistsGroups(config.meta).size > 0
  ) {
    literalDefs.push({
      permission: rbacHandler(config.permissions.list),
      method: "get",
      path: `${base}/check-exists`,
      handler: asyncHandler(async (req, res) => {
        let filters;
        try {
          filters = validateCheckExistsFilters(config.meta, (req.query as { filters?: unknown }).filters);
        } catch (e) {
          // The SDK ValidationError is a plain Error — translate it into
          // the BE ApiError so the RFC 7807 mapper emits a real 400.
          if (e instanceof Error && e.name === "ValidationError") {
            throw new ValidationError(e.message, { internal_code: "VALIDATION_ERROR" });
          }
          throw e;
        }
        const exists = await (service as unknown as { checkExists: (f: unknown) => Promise<boolean> }).checkExists(filters);
        res.json({ available: !exists });
      }),
    });
  }

  // audit-actors — the `options_source:"audit.actors"` vocabulary feed:
  // DISTINCT writers of this entity's audit columns, label-resolved
  // server-side. Gated on the `list` permission (filter options are a
  // list-UX read). Literal route — must register BEFORE the `:uuid`
  // params (registerRoutes orders literalDefs first).
  // Registered for auditable entities with `list` permission — no trail
  // means no actors to feed (the US SDK router gates identically on
  // `hasAuditTrail`). The service getter stays lazy; the implementation
  // check still happens per-request.
  if (config.permissions.list && hasAuditTrail(config.entity as Parameters<typeof hasAuditTrail>[0])) {
    literalDefs.push({
      permission: rbacHandler(config.permissions.list),
      method: "get",
      path: `${base}/audit-actors`,
      handler: asyncHandler(async (_req, res) => {
        res.json({ items: (await service.auditActors?.()) ?? [] });
      }),
    });
  }

  registerRoutes(router, [...literalDefs, ...(config.extraRoutes ?? []), ...paramDefs]);

  // OpenAPI self-documentation: the action set the router ACTUALLY
  // registered (same `perms()` presence logic — duplicate included) is
  // pushed into a module registry; the openapi router merges the generated
  // canonical paths under the hand-written spec, so hand-written entries
  // still win where they exist.
  const registeredOps = (Object.keys(defaults) as EntityAction[]).filter((a) => perms(a));
  entitySpecRegistry.push({ entity: config.entityName, ops: registeredOps });
  return router;
}

// ─── OpenAPI spec registry ──────────────────────────────────────────────────
// Filled by makeEntityRouter() calls at startup; consumed by
// collectEntitySpecPaths() when /api/v1/openapi.json is served — the spec is
// always in sync with the routes that exist.

const ACTION_TO_CRUD_OP = {
  meta: "meta", list: "list", get: "get", create: "create",
  update: "update", delete: "delete", purge: "purge", restore: "restore",
  audit: "audit", duplicate: "duplicate",
  bulkDelete: "bulk_delete", bulkRestore: "bulk_restore", bulkUpdate: "bulk_update",
} as const;

export interface EntitySpecEntry {
  entity: string;
  ops: EntityAction[];
  tag?: string;
  label?: string;
}

const entitySpecRegistry: EntitySpecEntry[] = [];

/** Merged canonical CRUD paths for every entity registered via makeEntityRouter. */
export function collectEntitySpecPaths(): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const entry of entitySpecRegistry) {
    Object.assign(
      merged,
      entityCrudSpec(entry.entity, {
        ops: entry.ops.map((a) => ACTION_TO_CRUD_OP[a]),
        ...(entry.tag ? { tag: entry.tag } : {}),
        ...(entry.label ? { label: entry.label } : {}),
      }),
    );
  }
  return merged;
}
