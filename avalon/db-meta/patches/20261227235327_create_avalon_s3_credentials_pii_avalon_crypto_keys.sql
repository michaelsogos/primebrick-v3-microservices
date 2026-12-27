-- Primebrick: entity → database patch
-- pb:requires-review
-- generatedAt: 2026-12-27T23:53:27.486Z

CREATE SCHEMA IF NOT EXISTS "avalon";

CREATE TABLE IF NOT EXISTS "avalon"."s3_credentials_pii" (
  "entity_uuid" uuid NOT NULL,
  "secret_key_ciphertext" text,
  PRIMARY KEY ("entity_uuid")
);

CREATE SCHEMA IF NOT EXISTS "avalon";

CREATE TABLE IF NOT EXISTS "avalon"."crypto_keys" (
  "subject_id" text NOT NULL,
  "wrapped_dek" text,
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "destroyed_at" timestamptz,
  PRIMARY KEY ("subject_id")
);

-- ── review section (runs only after approval) ──
-- REVIEW type change "sha256" entity≈raw:char(64) db≈char (may rewrite the table)
ALTER TABLE "avalon"."object_versions" ALTER COLUMN "sha256" TYPE char(64);
-- REVIEW type change "token_hash" entity≈raw:char(64) db≈char (may rewrite the table)
ALTER TABLE "avalon"."access_tickets" ALTER COLUMN "token_hash" TYPE char(64);
-- REVIEW type change "sha256" entity≈raw:char(64) db≈char (may rewrite the table)
ALTER TABLE "avalon"."quarantine_cases" ALTER COLUMN "sha256" TYPE char(64);
-- REVIEW type change "sha256" entity≈raw:char(64) db≈char (may rewrite the table)
ALTER TABLE "avalon"."public_assets" ALTER COLUMN "sha256" TYPE char(64);
-- REVIEW type change "version" entity≈int4 db≈int8 (may rewrite the table)
ALTER TABLE "avalon"."retention_policies" ALTER COLUMN "version" TYPE int4;
-- REVIEW type change "shape" entity≈varchar db≈text (may rewrite the table)
ALTER TABLE "avalon"."retention_policies" ALTER COLUMN "shape" TYPE varchar(16);
-- set default "created_by" → 'system' (db=(none))
ALTER TABLE "avalon"."retention_policies" ALTER COLUMN "created_by" SET DEFAULT 'system';
-- set default "updated_by" → 'system' (db=(none))
ALTER TABLE "avalon"."retention_policies" ALTER COLUMN "updated_by" SET DEFAULT 'system';
-- set default "uuid" → uuidv7() (db=(none))
ALTER TABLE "avalon"."retention_policies" ALTER COLUMN "uuid" SET DEFAULT uuidv7();
-- REVIEW type change "version" entity≈int4 db≈int8 (may rewrite the table)
ALTER TABLE "avalon"."quota_policies" ALTER COLUMN "version" TYPE int4;
-- set default "created_by" → 'system' (db=(none))
ALTER TABLE "avalon"."quota_policies" ALTER COLUMN "created_by" SET DEFAULT 'system';
-- set default "updated_by" → 'system' (db=(none))
ALTER TABLE "avalon"."quota_policies" ALTER COLUMN "updated_by" SET DEFAULT 'system';
-- set default "uuid" → uuidv7() (db=(none))
ALTER TABLE "avalon"."quota_policies" ALTER COLUMN "uuid" SET DEFAULT uuidv7();

-- WARN: DB-only index "object_versions_physical_uq" on avalon.object_versions — not dropped
-- WARN: DB-only index "object_versions_object_seq_uq" on avalon.object_versions — not dropped
-- WARN: DB-only index "object_versions_scan_idx" on avalon.object_versions — not dropped
-- WARN: DB-only foreign key "object_versions_object_uuid_fkey" on avalon.object_versions — not dropped
-- WARN: DB-only index "access_tickets_token_uq" on avalon.access_tickets — not dropped
-- WARN: DB-only index "access_tickets_expiry_idx" on avalon.access_tickets — not dropped
-- WARN: DB-only foreign key "access_tickets_namespace_uuid_fkey" on avalon.access_tickets — not dropped
-- WARN: DB-only foreign key "access_tickets_object_uuid_fkey" on avalon.access_tickets — not dropped
-- WARN: DB-only foreign key "access_tickets_object_version_uuid_fkey" on avalon.access_tickets — not dropped
-- WARN: DB-only index "quarantine_cases_status_idx" on avalon.quarantine_cases — not dropped
-- WARN: DB-only index "quarantine_cases_version_live_uq" on avalon.quarantine_cases — not dropped
-- WARN: DB-only foreign key "quarantine_cases_object_uuid_fkey" on avalon.quarantine_cases — not dropped
-- WARN: DB-only foreign key "quarantine_cases_object_version_uuid_fkey" on avalon.quarantine_cases — not dropped
-- WARN: DB-only index "public_assets_path_live_uq" on avalon.public_assets — not dropped
-- WARN: DB-only foreign key "public_assets_object_uuid_fkey" on avalon.public_assets — not dropped
-- WARN: DB-only foreign key "public_assets_object_version_uuid_fkey" on avalon.public_assets — not dropped
-- WARN: DB-only index "retention_policies_live_object_uq" on avalon.retention_policies — not dropped
-- WARN: DB-only index "retention_policies_live_global_uq" on avalon.retention_policies — not dropped
-- WARN: DB-only index "quota_policies_live_ns_uq" on avalon.quota_policies — not dropped
-- WARN: DB-only index "quota_policies_live_global_uq" on avalon.quota_policies — not dropped
