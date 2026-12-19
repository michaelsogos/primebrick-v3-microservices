-- Primebrick: entity → database patch
-- generatedAt: 2026-12-16T12:45:37.712Z

CREATE SCHEMA IF NOT EXISTS "crm";

CREATE TABLE IF NOT EXISTS "crm"."customers_pii" (
  "entity_uuid" uuid NOT NULL,
  "email" text,
  "tax_code" text,
  PRIMARY KEY ("entity_uuid")
);

CREATE SCHEMA IF NOT EXISTS "crm";

CREATE TABLE IF NOT EXISTS "crm"."local_addresses_pii" (
  "entity_uuid" uuid NOT NULL,
  "street" text,
  "street2" text,
  "postal_code" text,
  "city" text,
  "province" text,
  "country" text,
  "lat" text,
  "lng" text,
  PRIMARY KEY ("entity_uuid")
);

CREATE SCHEMA IF NOT EXISTS "crm";

CREATE TABLE IF NOT EXISTS "crm"."customer_contacts_pii" (
  "entity_uuid" uuid NOT NULL,
  "value" text,
  "label" text,
  PRIMARY KEY ("entity_uuid")
);

CREATE SCHEMA IF NOT EXISTS "crm";

CREATE TABLE IF NOT EXISTS "crm"."customer_consents_pii" (
  "entity_uuid" uuid NOT NULL,
  "ip" text,
  "user_agent" text,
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

ALTER TABLE "crm"."customer_consents" ADD COLUMN IF NOT EXISTS "anonymized_at" timestamptz;
-- WARN: DB-only column "ip" on crm.customer_consents — not dropped
-- WARN: DB-only column "user_agent" on crm.customer_consents — not dropped
-- WARN: DB-only index "customer_consents_customer_uuid_idx" on crm.customer_consents — not dropped
-- WARN: DB-only foreign key "customer_consents_customer_uuid_fkey" on crm.customer_consents — not dropped
