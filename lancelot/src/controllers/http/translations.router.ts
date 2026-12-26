/**
 * translations.router — thin controller for the translation CRUD gateway.
 *
 * Endpoints:
 *   PUBLIC READ (no auth):
 *     GET /api/v1/system/translations/public/:language
 *   RUNTIME READ (authenticated):
 *     GET /api/v1/system/translations/find?matches[]=…&language=…
 *     GET /api/v1/system/translations/:module/:language
 *   ADMIN CRUD (translation.* perms — standard entity pattern):
 *     GET    /api/v1/entities/translation/list?module={code}
 *     POST   /api/v1/entities/translation?module={code}
 *     PUT    /api/v1/entities/translation/:uuid?module={code}
 *     DELETE /api/v1/entities/translation/:uuid?module={code}
 *     POST   /api/v1/entities/translation/:uuid/restore?module={code}
 *
 * The router contains NO business logic — all DAL access and cache handling
 * lives in TranslationsService. Errors are thrown as `ApiError` subclasses
 * and converted to RFC 7807 by the centralized `errorHandler`.
 */

import type { RequestHandler } from "express";
import { z } from "zod";
import { zBoundedInt } from "../../http/validation.js";

import { makeProtectedRouter } from "../../http/protected-router.js";
import { asyncHandler } from "../../http/async-handler.js";
import { rbacHandler } from "../../modules/auth/rbac.middleware.js";
import { Permission, isSlug, isSupportedLanguage, isValidTranslationKey, type CacheEntry, type I18nDict } from "@primebrick/sdk";
import { ValidationError } from "../../http/api-errors.js";
import { etagMiddleware } from "../../http/etag-middleware.js";
import { entityOnlyWriteBody } from "../../http/entity-write.js";
import { ListQueryBaseSchema } from "../../http/list-query.js";
import { TranslationsService } from "../../modules/system/translations.service.js";

const ModuleCodeSchema = z
  .string()
  .min(1)
  .max(50)
  .refine(isSlug, { message: "app.common.validation.slug" });

const LanguageSchema = z
  .string()
  .min(2)
  .max(10)
  .regex(/^[a-z]{2}-[A-Z]{2}$/, { message: "Language must be BCP 47 (e.g. en-GB)" })
  .refine(isSupportedLanguage, { message: "Language must be one of the supported languages" });

const UuidSchema = z.string().uuid();

/** `[a-z0-9_]+` dot-separated segments, ≥2 — the ONE key grammar (core). */
const TranslationKeySchema = z
  .string()
  .min(1)
  .max(255)
  .refine(isValidTranslationKey, { message: "app.common.validation.dotted_key" });

const TranslationCreateSchema = z.object({
  key: TranslationKeySchema,
  language: LanguageSchema,
  value: z.string(),
});

const TranslationUpdateSchema = z.object({
  key: TranslationKeySchema.optional(),
  language: LanguageSchema.optional(),
  value: z.string().optional(),
  version: zBoundedInt(0, Number.MAX_SAFE_INTEGER),
});

// Write-payload standard: `{entity}` — a translation row never carries
// piggybacked translations (entityOnlyWriteBody rejects the sibling).
const TranslationCreateWriteSchema = entityOnlyWriteBody(TranslationCreateSchema);
const TranslationUpdateWriteSchema = entityOnlyWriteBody(TranslationUpdateSchema);

// Canonical entity list contract — `filters[i][field|op|value]` WHERE
// terms, `search`/`search_in`, `connector`, sort, paging, deleted_records
// all come from the shared base. `module` selects the schema and
// `language` stays a dedicated convenience param (merged via extraFilters).
const ListQuerySchema = ListQueryBaseSchema.extend({
  module: ModuleCodeSchema,
  language: LanguageSchema.optional(),
});

const ModuleQuerySchema = z.object({
  module: ModuleCodeSchema,
});

// findTranslations — `matches` arrives as `matches[]=a&matches[]=b`
// (Express array) or `matches=a,b` (csv); the SERVICE owns the matcher
// grammar + namespace gate — transport validates shape only.
const FindQuerySchema = z.object({
  matches: z
    .union([z.string(), z.array(z.string())])
    .transform((v) => (Array.isArray(v) ? v : v.split(",")))
    .pipe(z.array(z.string()).min(1).max(64)),
  language: LanguageSchema.optional(),
});

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown, detail: string): T {
  const r = schema.safeParse(value);
  if (!r.success) {
    throw new ValidationError(detail, { internal_code: "VALIDATION_ERROR" });
  }
  return r.data;
}

export function translationsRouter() {
  const router = makeProtectedRouter();
  const service = new TranslationsService();

  // Transport helpers: shared param validators.
  const validateModuleParam: RequestHandler = (req, _res, next) => {
    req.params.module = parseOrThrow(ModuleCodeSchema, req.params.module as string, "Invalid module code");
    next();
  };
  const validateLanguageParam: RequestHandler = (req, _res, next) => {
    req.params.language = parseOrThrow(LanguageSchema, req.params.language as string, "Invalid language code");
    next();
  };
  const validateModuleQuery: RequestHandler = (req, _res, next) => {
    parseOrThrow(ModuleQuerySchema, req.query, "Missing or invalid module query param");
    next();
  };
  const validateUuidParam: RequestHandler = (req, _res, next) => {
    req.params.uuid = parseOrThrow(UuidSchema, req.params.uuid as string, "Invalid UUID");
    next();
  };
  const writeModule = (req: { query: unknown }): string =>
    parseOrThrow(ModuleQuerySchema, req.query, "Missing or invalid module query param").module;

  // ─── RUNTIME READ (authenticated user) ──────────────────────────────────
  // findTranslations — the one documented cross-domain translation read:
  // only the caller-requested keys, one query surface, never a full dump.
  // Registered BEFORE /:module/:language — 'find' would otherwise bind :module.
  router.get(
    "/api/v1/system/translations/find",
    rbacHandler([Permission.AUTHENTICATED_USER]),
    asyncHandler(async (req, res) => {
      const query = parseOrThrow(FindQuerySchema, req.query, "Invalid query parameters");
      res.json(await service.findTranslations(query.matches, query.language));
    }),
  );

  router.get(
    "/api/v1/system/translations/:module/:language",
    rbacHandler([Permission.AUTHENTICATED_USER]),
    validateModuleParam,
    validateLanguageParam,
    asyncHandler(async (req, res, next) => {
      res.locals.cacheEntry = await service.getI18nDict(req.params.module as string, req.params.language as string);
      next();
    }),
    etagMiddleware(),
    asyncHandler(async (_req, res) => {
      res.json((res.locals.cacheEntry as CacheEntry<I18nDict>).data);
    }),
  );

  // ─── ADMIN CRUD (translation.* perms — standard entity pattern) ─────────
  router.get(
    "/api/v1/entities/translation/list",
    rbacHandler([Permission.TRANSLATION_READ_ALL]),
    asyncHandler(async (req, res) => {
      const query = parseOrThrow(ListQuerySchema, req.query, "Invalid query parameters");
      res.json(await service.listTranslations(query.module, query));
    }),
  );

  router.post(
    "/api/v1/entities/translation",
    rbacHandler([Permission.TRANSLATION_CREATE_SINGLE]),
    asyncHandler(async (req, res) => {
      const body = parseOrThrow(TranslationCreateWriteSchema, req.body, "Invalid request body");
      const created = await service.createTranslation(writeModule(req), body.entity);
      res.status(201).json(created);
    }),
  );

  router.put(
    "/api/v1/entities/translation/:uuid",
    rbacHandler([Permission.TRANSLATION_UPDATE_SINGLE]),
    validateUuidParam,
    asyncHandler(async (req, res) => {
      const body = parseOrThrow(TranslationUpdateWriteSchema, req.body, "Invalid request body");
      res.json(await service.updateTranslation(writeModule(req), req.params.uuid as string, body.entity));
    }),
  );

  router.delete(
    "/api/v1/entities/translation/:uuid",
    rbacHandler([Permission.TRANSLATION_DELETE_SINGLE]),
    validateModuleQuery,
    validateUuidParam,
    asyncHandler(async (req, res) => {
      await service.softDelete(writeModule(req), req.params.uuid as string);
      res.status(204).send();
    }),
  );

  router.post(
    "/api/v1/entities/translation/:uuid/restore",
    rbacHandler([Permission.TRANSLATION_RESTORE_SINGLE]),
    validateModuleQuery,
    validateUuidParam,
    asyncHandler(async (req, res) => {
      await service.restoreTranslation(writeModule(req), req.params.uuid as string);
      res.status(204).send();
    }),
  );

  return router;
}
