-- Primebrick: entity → database patch
-- generatedAt: 2026-12-11T12:04:06.630Z

ALTER TABLE "public"."service_registry" ADD COLUMN IF NOT EXISTS "licensing" jsonb;
