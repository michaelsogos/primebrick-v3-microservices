-- Primebrick: entity → database patch
-- generatedAt: 2026-12-19T11:34:27.047Z

ALTER TABLE "public"."service_registry" ADD COLUMN IF NOT EXISTS "instance_id" text;
