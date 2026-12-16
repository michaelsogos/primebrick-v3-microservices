-- Primebrick: entity → database patch
-- generatedAt: 2026-12-16T11:15:18.454Z

CREATE SCHEMA IF NOT EXISTS "emailsender";

CREATE TABLE IF NOT EXISTS "emailsender"."providers_pii" (
  "entity_uuid" uuid NOT NULL,
  "api_key" text,
  PRIMARY KEY ("entity_uuid")
);

CREATE SCHEMA IF NOT EXISTS "emailsender";

CREATE TABLE IF NOT EXISTS "emailsender"."crypto_keys" (
  "subject_id" text NOT NULL,
  "wrapped_dek" text,
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "destroyed_at" timestamptz,
  PRIMARY KEY ("subject_id")
);

ALTER TABLE "emailsender"."providers" ADD COLUMN IF NOT EXISTS "anonymized_at" timestamptz;
-- WARN: DB-only column "api_key" on emailsender.providers — not dropped
