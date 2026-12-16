-- Primebrick: entity → database patch
-- generatedAt: 2026-12-16T10:47:40.985Z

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

CREATE TABLE IF NOT EXISTS "crm"."crypto_keys" (
  "subject_id" text NOT NULL,
  "wrapped_dek" text,
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "destroyed_at" timestamptz,
  PRIMARY KEY ("subject_id")
);

ALTER TABLE "crm"."local_addresses" ADD COLUMN IF NOT EXISTS "anonymized_at" timestamptz;
ALTER TABLE "crm"."customer_contacts" ADD COLUMN IF NOT EXISTS "anonymized_at" timestamptz;
-- WARN: DB-only column "street" on crm.local_addresses — not dropped
-- WARN: DB-only column "postal_code" on crm.local_addresses — not dropped
-- WARN: DB-only column "city" on crm.local_addresses — not dropped
-- WARN: DB-only column "province" on crm.local_addresses — not dropped
-- WARN: DB-only column "country" on crm.local_addresses — not dropped
-- WARN: DB-only column "lat" on crm.local_addresses — not dropped
-- WARN: DB-only column "lng" on crm.local_addresses — not dropped
-- WARN: DB-only column "street2" on crm.local_addresses — not dropped
-- WARN: DB-only index "local_addresses_type_idx" on crm.local_addresses — not dropped
-- WARN: DB-only index "local_addresses_customer_uuid_idx" on crm.local_addresses — not dropped
-- WARN: DB-only foreign key "local_addresses_customer_uuid_fkey" on crm.local_addresses — not dropped
-- WARN: DB-only column "value" on crm.customer_contacts — not dropped
-- WARN: DB-only column "label" on crm.customer_contacts — not dropped
-- WARN: DB-only index "customer_contacts_type_idx" on crm.customer_contacts — not dropped
-- WARN: DB-only index "customer_contacts_customer_uuid_idx" on crm.customer_contacts — not dropped
-- WARN: DB-only foreign key "customer_contacts_customer_uuid_fkey" on crm.customer_contacts — not dropped
