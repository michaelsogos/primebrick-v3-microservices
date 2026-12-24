-- Primebrick: entity → database patch
-- generatedAt: 2026-12-23T14:35:14.748Z

ALTER TABLE "blaise"."document_templates" ADD COLUMN IF NOT EXISTS "source_sha256" varchar(64);
