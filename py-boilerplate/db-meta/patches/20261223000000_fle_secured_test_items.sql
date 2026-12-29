-- Primebrick: FLE write-path surface (W-FLE.3) — crypto_keys + test_items_pii.
-- Mirror of the reference DDL shape (crm patch 20261214235209): the ext table
-- carries one text column per secured field, keyed on the row uuid; the
-- custody table binds subject → wrapped DEK, born lazy at first secured write.
-- The base table NEVER carries the secured column — physical absence is the
-- enforcement. anonymized_at rides the base as in the reference shape (the
-- erasure wave consumes it).

CREATE SCHEMA IF NOT EXISTS "py_boilerplate";

CREATE TABLE IF NOT EXISTS "py_boilerplate"."test_items_pii" (
  "entity_uuid" uuid NOT NULL,
  "secret_note" text,
  PRIMARY KEY ("entity_uuid")
);

CREATE TABLE IF NOT EXISTS "py_boilerplate"."crypto_keys" (
  "subject_id" text NOT NULL,
  "wrapped_dek" text,
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "destroyed_at" timestamptz,
  PRIMARY KEY ("subject_id")
);

ALTER TABLE "py_boilerplate"."test_items" ADD COLUMN IF NOT EXISTS "anonymized_at" timestamptz;
