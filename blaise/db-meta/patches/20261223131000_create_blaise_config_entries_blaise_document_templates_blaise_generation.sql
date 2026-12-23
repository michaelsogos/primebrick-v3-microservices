-- Primebrick: entity → database patch
-- generatedAt: 2026-12-23T12:12:14.368Z

CREATE SCHEMA IF NOT EXISTS "blaise";

CREATE TABLE IF NOT EXISTS "blaise"."config_entries" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "key" varchar(100) NOT NULL,
  "value" text,
  "type" varchar(50) NOT NULL,
  "type_config" text,
  "label_key" varchar(100),
  "description_key" varchar(100),
  "reserved" boolean NOT NULL,
  "group_key" varchar(100),
  PRIMARY KEY ("uuid")
);

CREATE UNIQUE INDEX IF NOT EXISTS "config_entries_key_uq" ON "blaise"."config_entries" ("key") WHERE deleted_at IS NULL;

CREATE SCHEMA IF NOT EXISTS "blaise";

CREATE TABLE IF NOT EXISTS "blaise"."document_templates" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "code" varchar(120) NOT NULL,
  "language_iso" varchar(10) NOT NULL,
  "name" varchar(200) NOT NULL,
  "description" text,
  "variables" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "source_object_uuid" uuid,
  "enabled" boolean DEFAULT true NOT NULL,
  PRIMARY KEY ("uuid")
);

CREATE UNIQUE INDEX IF NOT EXISTS "document_templates_code_uq" ON "blaise"."document_templates" ("code") WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS "blaise"."document_templates_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('blaise.document_templates_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'blaise.document_templates_audit';

CREATE INDEX IF NOT EXISTS "document_templates_audit_entity_uuid_idx" ON "blaise"."document_templates_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "document_templates_audit_action_idx" ON "blaise"."document_templates_audit" ("action");

CREATE SCHEMA IF NOT EXISTS "blaise";

CREATE TABLE IF NOT EXISTS "blaise"."generation_requests" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "template_uuid" uuid,
  "requester_user_uuid" uuid,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "status" varchar(32) DEFAULT 'queued' NOT NULL,
  "attempts" int4 DEFAULT 0 NOT NULL,
  "error" text,
  "taken_at" timestamptz,
  "finished_at" timestamptz,
  PRIMARY KEY ("uuid")
);

CREATE TABLE IF NOT EXISTS "blaise"."generation_requests_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('blaise.generation_requests_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'blaise.generation_requests_audit';

CREATE INDEX IF NOT EXISTS "generation_requests_audit_entity_uuid_idx" ON "blaise"."generation_requests_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "generation_requests_audit_action_idx" ON "blaise"."generation_requests_audit" ("action");

CREATE SCHEMA IF NOT EXISTS "blaise";

CREATE TABLE IF NOT EXISTS "blaise"."generation_logs" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "request_uuid" uuid,
  "template_uuid" uuid,
  "template_version" int4,
  "template_sha256" varchar(64),
  "output_object_uuid" uuid,
  "delivery_channel" varchar(32),
  "delivery_state" varchar(32),
  "page_count" int4,
  "bytes" int8,
  "duration_ms" int4,
  "error" text,
  PRIMARY KEY ("uuid")
);

CREATE TABLE IF NOT EXISTS "blaise"."generation_logs_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('blaise.generation_logs_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'blaise.generation_logs_audit';

CREATE INDEX IF NOT EXISTS "generation_logs_audit_entity_uuid_idx" ON "blaise"."generation_logs_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "generation_logs_audit_action_idx" ON "blaise"."generation_logs_audit" ("action");

CREATE SCHEMA IF NOT EXISTS "blaise";

CREATE TABLE IF NOT EXISTS "blaise"."sequences" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "name" varchar(100) NOT NULL,
  "pattern" text NOT NULL,
  "step" int8 DEFAULT 1 NOT NULL,
  "start" int8 DEFAULT 1 NOT NULL,
  "tz" varchar(100) DEFAULT 'UTC' NOT NULL,
  "description_key" varchar(200),
  "sez" varchar(200),
  "sez2" varchar(200),
  "sez3" varchar(200),
  "binding_key" varchar(130),
  "revive_every" varchar(40),
  "revive_grace" varchar(40),
  "revive_slot" varchar(10),
  "expire_at" timestamptz,
  "switch_at" timestamptz,
  "default_from" timestamptz,
  "revived_from" uuid,
  "revived_at" timestamptz,
  "revived_by" varchar(100),
  PRIMARY KEY ("uuid")
);

CREATE INDEX IF NOT EXISTS "sequences_binding_key_default_from_idx" ON "blaise"."sequences" ("binding_key", "default_from" DESC NULLS LAST) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS "blaise"."sequences_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('blaise.sequences_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'blaise.sequences_audit';

CREATE INDEX IF NOT EXISTS "sequences_audit_entity_uuid_idx" ON "blaise"."sequences_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "sequences_audit_action_idx" ON "blaise"."sequences_audit" ("action");

CREATE SCHEMA IF NOT EXISTS "blaise";

CREATE TABLE IF NOT EXISTS "blaise"."sequence_counters" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "sequence_uuid" uuid NOT NULL,
  "period_key" varchar(64) DEFAULT '' NOT NULL,
  "partition_key" varchar(255) DEFAULT '' NOT NULL,
  "counter" int8 NOT NULL,
  "last_alloc_at" timestamptz,
  "last_alloc_by" varchar(100),
  "last_alloc_count" int8,
  PRIMARY KEY ("uuid")
);

CREATE UNIQUE INDEX IF NOT EXISTS "sequence_counters_identity" ON "blaise"."sequence_counters" ("sequence_uuid", "period_key", "partition_key");
