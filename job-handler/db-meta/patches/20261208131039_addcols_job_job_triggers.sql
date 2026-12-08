-- Primebrick: entity → database patch
-- generatedAt: 2026-12-08T13:10:39.935Z

ALTER TABLE "job"."job_triggers" ADD COLUMN IF NOT EXISTS "suspended_at" timestamptz;
ALTER TABLE "job"."job_triggers" ADD COLUMN IF NOT EXISTS "suspended_reason" text;
