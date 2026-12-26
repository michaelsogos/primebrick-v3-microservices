/**
 * entity-write — shared `{ entity, translations? }` write-payload standard
 * for all `/api/v1/entities/:entity` single-row writes (POST create,
 * PUT update).
 *
 * The envelope wraps an existing entity body schema WITHOUT touching its
 * validation rules: `entityWriteBody(S)` produces
 * `{ entity: S, translations?: PendingTranslation[] }` as a strict object —
 * a flat legacy body fails with `unrecognized_keys` (400, hard break).
 *
 * `translations` piggyback rows are inserted in the SAME transaction as the
 * entity write (atomic: all-or-nothing) via `persistPendingTranslations`
 * inside `dal.transaction`. They are translation WRITES and therefore
 * require `translation.create.single` on top of the route's gate
 * (`assertTranslationsPermission`).
 *
 * Bulk ops (bulk-update, bulk-delete, bulk-restore, duplicate) are exempt:
 * they already run atomic via streams + temp tables and their bodies are not
 * entity payloads. The translation entity itself uses `entityOnlyWriteBody`
 * — a translation row has no translations.
 */

import type { Request } from "express";
import { z } from "zod";

import { Permission, checkRbac, checkEntityFields, type EntityMeta } from "@primebrick/sdk";
import type { Repository } from "@primebrick/dal-pg";
import {dalInfra} from "../db/dal-gateway.js";

import { ForbiddenError, ValidationError } from "./api-errors.js";

/**
 * Optimistic-concurrency guard for DELETE/restore — `?version=N` travels with
 * the uuid (resource in path, params in query string). Required on every
 * auditable entity write: it is the caller's observed version, never fetched
 * server-side (that would elude the guard).
 */
const VersionQuerySchema = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).transform(BigInt);

export function requireVersionQuery(req: Request): bigint {
  const parsed = VersionQuerySchema.safeParse(req.query.version);
  if (!parsed.success) {
    throw new ValidationError("Query param 'version' (int) is required for this write", {
      instance: req.originalUrl,
      internal_code: "VERSION_REQUIRED",
    });
  }
  return parsed.data;
}
import { TranslationsService } from "../modules/system/translations.service.js";

export const PendingTranslationSchema = z.object({
  key: z.string().min(1).max(255),
  language: z.string().min(1).max(10),
  value: z.string(),
});
export type PendingTranslation = z.infer<typeof PendingTranslationSchema>;

/**
 * Wrap an entity body schema into the `{entity, translations?}` standard.
 * The inner schema is used verbatim — all Zod rules, superRefine and
 * partial() are preserved unchanged.
 */
export function entityWriteBody<S extends z.ZodTypeAny>(entitySchema: S) {
  return z
    .object({
      entity: entitySchema,
      translations: z.array(PendingTranslationSchema).optional(),
    })
    .strict();
}

/**
 * Same envelope for entities that may never carry piggybacked translations
 * (the translation entity itself). `.strict()` rejects a `translations`
 * sibling with `unrecognized_keys`.
 */
export function entityOnlyWriteBody<S extends z.ZodTypeAny>(entitySchema: S) {
  return z.object({ entity: entitySchema }).strict();
}

/**
 * Meta-derived entity body — the wire twin of the form's
 * `fieldSpecToZod` binder. Field semantics are evaluated by the SHARED
 * core predicate `checkEntityFields` (the same rules the FE form and the
 * US entity routers run), so a BE-owned entity cannot accept a value its
 * own form would reject. `partial: true` is update semantics — only
 * present keys constrain the outcome.
 *
 * `config.meta` is the STATIC meta (nullable is injected at serve time),
 * so this enforces value rules on present fields; NOT NULL remains the
 * persistence contract.
 */
export function entityFieldsBody(meta: EntityMeta, opts: { partial?: boolean } = {}) {
  return entityWriteBody(
    z.record(z.string(), z.unknown()).superRefine((entity, ctx) => {
      for (const i of checkEntityFields(meta, entity, { partial: opts.partial ?? false })) {
        ctx.addIssue({ code: "custom", path: ["entity", i.path], message: i.message });
      }
    }),
  );
}

/**
 * Piggybacked translation rows are translation WRITES — they require
 * `translation.create.single` on top of the route's existing permission gate.
 * No-op when no translations are present.
 */
export function assertTranslationsPermission(
  req: Request,
  translations: PendingTranslation[] | undefined,
): void {
  if (!translations?.length) return;
  const rbac = checkRbac(req.user!, [Permission.TRANSLATION_CREATE_SINGLE]);
  if (!rbac.allowed) {
    throw new ForbiddenError("Missing permission: translation.create.single", {
      internal_code: "RBAC_MISSING_PERMISSION",
    });
  }
}

/**
 * Insert pending translation rows inside an open transaction.
 * Statement-level idempotent (onConflict: "ignore" → ON CONFLICT DO
 * NOTHING): a duplicate (key, language) is skipped, never fatal.
 * Key prefix == translation module code (app.*, system.*, custom.*).
 */
export async function persistPendingTranslations(
  translationsSvc: TranslationsService,
  rows: PendingTranslation[],
  tx: Repository,
): Promise<void> {
  for (const t of rows) {
    await translationsSvc.createTranslation(t.key.split(".")[0], t, {
      tx,
      onConflict: "ignore",
    });
  }
}

/**
 * Post-commit cache invalidation for piggybacked translations: flush the
 * i18n dict of every touched module (key prefix).
 */
export async function invalidateTranslationModules(
  translationsSvc: TranslationsService,
  rows: PendingTranslation[],
): Promise<void> {
  const modules = new Set(rows.map((t) => t.key.split(".")[0]));
  for (const moduleCode of modules) {
    await translationsSvc.invalidateModuleCache(moduleCode);
  }
}

/**
 * Router-level write orchestrator for the `{entity, translations?}` standard.
 *
 * - `translations` empty → `write()` runs plain (no tx overhead).
 * - `translations` present → entity write + translation inserts commit in ONE
 *   transaction; `invalidateEntityCache` + i18n dict invalidation run
 *   post-commit.
 *
 * `write(tx?)` must forward `tx` down to the dal write so the entity row
 * lands in the same transaction. `tx` is the tx-scoped Repository handed
 * out by `dal.transaction` — callers never see a raw `PoolClient`.
 */
export async function runEntityWrite<T>(
  translations: PendingTranslation[] | undefined,
  write: (tx?: Repository) => Promise<T>,
  invalidateEntityCache?: () => Promise<void>,
): Promise<T> {
  if (!translations?.length) {
    return write();
  }
  const translationsSvc = new TranslationsService();
  const result = await dalInfra().transaction(async (tx) => {
    const out = await write(tx);
    await persistPendingTranslations(translationsSvc, translations, tx);
    return out;
  });
  // Post-commit: deferred cache invalidation (entity cache + i18n dicts)
  if (invalidateEntityCache) await invalidateEntityCache();
  await invalidateTranslationModules(translationsSvc, translations);
  return result;
}
