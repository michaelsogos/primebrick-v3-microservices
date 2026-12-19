-- FLE key custody rows (CRM precedent 20261214235209): per-subject wrapped
-- DEKs live schema-local — the write path seals under the subject's DEK.
CREATE TABLE IF NOT EXISTS "storage"."crypto_keys" (
  "subject_id" text NOT NULL,
  "wrapped_dek" text,
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "destroyed_at" timestamptz,
  PRIMARY KEY ("subject_id")
);
