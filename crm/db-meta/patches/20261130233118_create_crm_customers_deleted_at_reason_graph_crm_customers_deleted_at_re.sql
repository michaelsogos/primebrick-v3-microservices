-- Primebrick: entity → database patch
-- generatedAt: 2026-11-30T23:31:18.845Z

CREATE SCHEMA IF NOT EXISTS "crm";

CREATE TABLE IF NOT EXISTS "crm"."customers_deleted_at_reason_graph" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "code" varchar(50) NOT NULL,
  "sort" int4 NOT NULL,
  "condition" jsonb,
  "value" jsonb NOT NULL,
  PRIMARY KEY ("uuid")
);

CREATE UNIQUE INDEX IF NOT EXISTS "customers_deleted_at_reason_graph_code_uq" ON "crm"."customers_deleted_at_reason_graph" ("code") WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS "crm"."customers_deleted_at_reason_graph_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('crm.customers_deleted_at_reason_graph_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'crm.customers_deleted_at_reason_graph_audit';

CREATE INDEX IF NOT EXISTS "customers_deleted_at_reason_graph_audit_entity_uuid_idx" ON "crm"."customers_deleted_at_reason_graph_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "customers_deleted_at_reason_graph_audit_action_idx" ON "crm"."customers_deleted_at_reason_graph_audit" ("action");

CREATE SCHEMA IF NOT EXISTS "crm";

CREATE TABLE IF NOT EXISTS "crm"."customers_deleted_at_reasons" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "code" varchar(50) NOT NULL,
  "sort" int4 NOT NULL,
  "label_key" varchar(100) NOT NULL,
  PRIMARY KEY ("uuid")
);

CREATE UNIQUE INDEX IF NOT EXISTS "customers_deleted_at_reasons_code_uq" ON "crm"."customers_deleted_at_reasons" ("code") WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS "crm"."customers_deleted_at_reasons_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('crm.customers_deleted_at_reasons_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'crm.customers_deleted_at_reasons_audit';

CREATE INDEX IF NOT EXISTS "customers_deleted_at_reasons_audit_entity_uuid_idx" ON "crm"."customers_deleted_at_reasons_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "customers_deleted_at_reasons_audit_action_idx" ON "crm"."customers_deleted_at_reasons_audit" ("action");

ALTER TABLE "crm"."customers" ADD COLUMN IF NOT EXISTS "deleted_at_reason" varchar(200);
