-- Primebrick: entity → database patch
-- pb:segments
-- generatedAt: 2026-11-24T18:03:14.328Z

-- Handwritten: canonical (unprefixed) index names.
ALTER INDEX "herald"."herald_translations_key_language_uidx" RENAME TO "translations_key_language_uidx";
ALTER INDEX "herald"."herald_translations_language_idx" RENAME TO "translations_language_idx";

-- pb:begin-no-transaction
CREATE INDEX CONCURRENTLY IF NOT EXISTS "sequences_binding_key_default_from_idx" ON "herald"."sequences" ("binding_key", "default_from" DESC NULLS LAST) WHERE deleted_at IS NULL;
-- pb:end-no-transaction
