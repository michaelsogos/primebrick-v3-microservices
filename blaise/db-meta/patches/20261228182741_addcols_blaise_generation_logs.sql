-- Primebrick: entity → database patch
-- generatedAt: 2026-12-28T18:27:41.027Z

ALTER TABLE "blaise"."generation_logs" ADD COLUMN IF NOT EXISTS "tracking_token" uuid;
ALTER TABLE "blaise"."generation_logs" ADD COLUMN IF NOT EXISTS "opened_at" timestamptz;
-- WARN: DB-only index "generation_logs_owner_user_uuid_idx" on blaise.generation_logs — not dropped
