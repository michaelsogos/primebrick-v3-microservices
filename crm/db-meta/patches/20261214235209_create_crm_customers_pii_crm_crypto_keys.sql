-- Primebrick: entity → database patch
-- generatedAt: 2026-12-14T23:52:09.451Z

CREATE SCHEMA IF NOT EXISTS "crm";

CREATE TABLE IF NOT EXISTS "crm"."customers_pii" (
  "entity_uuid" uuid NOT NULL,
  "email" text,
  "tax_code" text,
  PRIMARY KEY ("entity_uuid")
);

CREATE SCHEMA IF NOT EXISTS "crm";

CREATE TABLE IF NOT EXISTS "crm"."crypto_keys" (
  "subject_id" text NOT NULL,
  "wrapped_dek" text,
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "destroyed_at" timestamptz,
  PRIMARY KEY ("subject_id")
);

ALTER TABLE "crm"."customers" ADD COLUMN IF NOT EXISTS "anonymized_at" timestamptz;
