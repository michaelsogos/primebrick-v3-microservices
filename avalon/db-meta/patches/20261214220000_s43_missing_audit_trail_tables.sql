-- S4.3 remediation — missing audit-trail tables for the 8 @AuditTrail entities
-- whose parent tables were hand-transcribed from the T3 artifact in S4.2 (the
-- artifact carries no audit DDL: audit tables are platform machinery derived
-- from the decorator, and compare only emits them alongside parent CREATEs).
-- Canonical shape: compare-emitted form + changed_by_name (the audit writer
-- inserts it since the audit-snapshot governance — write-side truth).
-- Forward-only: never edit shipped patches.

CREATE TABLE IF NOT EXISTS "storage"."namespaces_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "changed_by_name" text,
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('storage.namespaces_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'storage.namespaces_audit';

CREATE INDEX IF NOT EXISTS "namespaces_audit_entity_uuid_idx" ON "storage"."namespaces_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "namespaces_audit_action_idx" ON "storage"."namespaces_audit" ("action");

CREATE TABLE IF NOT EXISTS "storage"."objects_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "changed_by_name" text,
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('storage.objects_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'storage.objects_audit';

CREATE INDEX IF NOT EXISTS "objects_audit_entity_uuid_idx" ON "storage"."objects_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "objects_audit_action_idx" ON "storage"."objects_audit" ("action");

CREATE TABLE IF NOT EXISTS "storage"."object_versions_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "changed_by_name" text,
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('storage.object_versions_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'storage.object_versions_audit';

CREATE INDEX IF NOT EXISTS "object_versions_audit_entity_uuid_idx" ON "storage"."object_versions_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "object_versions_audit_action_idx" ON "storage"."object_versions_audit" ("action");

CREATE TABLE IF NOT EXISTS "storage"."object_grants_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "changed_by_name" text,
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('storage.object_grants_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'storage.object_grants_audit';

CREATE INDEX IF NOT EXISTS "object_grants_audit_entity_uuid_idx" ON "storage"."object_grants_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "object_grants_audit_action_idx" ON "storage"."object_grants_audit" ("action");

CREATE TABLE IF NOT EXISTS "storage"."public_assets_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "changed_by_name" text,
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('storage.public_assets_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'storage.public_assets_audit';

CREATE INDEX IF NOT EXISTS "public_assets_audit_entity_uuid_idx" ON "storage"."public_assets_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "public_assets_audit_action_idx" ON "storage"."public_assets_audit" ("action");

CREATE TABLE IF NOT EXISTS "storage"."quarantine_cases_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "changed_by_name" text,
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('storage.quarantine_cases_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'storage.quarantine_cases_audit';

CREATE INDEX IF NOT EXISTS "quarantine_cases_audit_entity_uuid_idx" ON "storage"."quarantine_cases_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "quarantine_cases_audit_action_idx" ON "storage"."quarantine_cases_audit" ("action");

CREATE TABLE IF NOT EXISTS "storage"."s3_credentials_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "changed_by_name" text,
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('storage.s3_credentials_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'storage.s3_credentials_audit';

CREATE INDEX IF NOT EXISTS "s3_credentials_audit_entity_uuid_idx" ON "storage"."s3_credentials_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "s3_credentials_audit_action_idx" ON "storage"."s3_credentials_audit" ("action");

CREATE TABLE IF NOT EXISTS "storage"."multipart_uploads_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "changed_by_name" text,
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('storage.multipart_uploads_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'storage.multipart_uploads_audit';

CREATE INDEX IF NOT EXISTS "multipart_uploads_audit_entity_uuid_idx" ON "storage"."multipart_uploads_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "multipart_uploads_audit_action_idx" ON "storage"."multipart_uploads_audit" ("action");

-- notification_rules_audit predates the audit-snapshot governance — the writer
-- contract now includes the frozen attribution column.
ALTER TABLE storage.notification_rules_audit ADD COLUMN IF NOT EXISTS changed_by_name text;

