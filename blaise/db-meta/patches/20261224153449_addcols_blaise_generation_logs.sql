-- Primebrick: entity → database patch
-- generatedAt: 2026-12-24T15:34:49.278Z
--
-- T7 user surface (ratifica 2026-12-24): the generation log IS the user's
-- staged processing-request view — one row per generation born at accept,
-- owner-scoped, carrying the explorer path of the delivered file.
-- Backfill honesty: legacy rows were completion-only events, so their status
-- is truthfully 'done'; owner reconstructs from the correlated request's
-- requester (NULL for machine generations — admin-visible only, correct);
-- file_path stays NULL — the delivery-path truth was never recorded and is
-- never reconstructed by guesswork.

ALTER TABLE "blaise"."generation_logs" ADD COLUMN IF NOT EXISTS "owner_user_uuid" uuid;
ALTER TABLE "blaise"."generation_logs" ADD COLUMN IF NOT EXISTS "status" varchar(32);
ALTER TABLE "blaise"."generation_logs" ADD COLUMN IF NOT EXISTS "file_path" text;

UPDATE "blaise"."generation_logs" SET "status" = 'done' WHERE "status" IS NULL;
ALTER TABLE "blaise"."generation_logs" ALTER COLUMN "status" SET NOT NULL;

UPDATE "blaise"."generation_logs" l
SET "owner_user_uuid" = r."requester_user_uuid"
FROM "blaise"."generation_requests" r
WHERE r."uuid" = l."request_uuid" AND l."owner_user_uuid" IS NULL;

CREATE INDEX IF NOT EXISTS "generation_logs_owner_user_uuid_idx" ON "blaise"."generation_logs" ("owner_user_uuid");
