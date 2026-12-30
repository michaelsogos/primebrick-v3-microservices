-- Wave-3 module certification (arch-module-certification.md §9.7) —
-- brick_enrollments: append-only audit of EVERY enrollment attempt,
-- succeeded or failed. The operator must always be able to answer: what
-- is running in my house, and who authorized it. Rows are never updated
-- nor deleted by the platform — audit is history.

CREATE TABLE IF NOT EXISTS "galahad"."brick_enrollments" (
  "uuid" uuid DEFAULT gen_random_uuid() NOT NULL,
  "module_code" text,
  "artifact_hash" text,
  "runtime_key_fingerprint" text,
  "author_fingerprint" text,
  "outcome" text NOT NULL,
  "rejection_code" text,
  "detail" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY ("uuid")
);

CREATE INDEX IF NOT EXISTS "brick_enrollments_created_at_idx" ON "galahad"."brick_enrollments" ("created_at");
CREATE INDEX IF NOT EXISTS "brick_enrollments_module_code_idx" ON "galahad"."brick_enrollments" ("module_code");
