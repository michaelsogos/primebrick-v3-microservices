-- Primebrick: entity → database patch
-- generatedAt: 2027-01-01T14:49:25.431Z

CREATE SCHEMA IF NOT EXISTS "bedivere";

CREATE TABLE IF NOT EXISTS "bedivere"."conformity_events" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "subject_type" varchar(40) NOT NULL,
  "subject_uuid" uuid NOT NULL,
  "subject_label" text,
  "state" varchar(30) NOT NULL,
  "assigned_to" uuid,
  "note" text,
  PRIMARY KEY ("uuid")
);

CREATE UNIQUE INDEX IF NOT EXISTS "conformity_events_subject_uq" ON "bedivere"."conformity_events" ("subject_type", "subject_uuid") WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS "bedivere"."conformity_events_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('bedivere.conformity_events_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'bedivere.conformity_events_audit';

CREATE INDEX IF NOT EXISTS "conformity_events_audit_entity_uuid_idx" ON "bedivere"."conformity_events_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "conformity_events_audit_action_idx" ON "bedivere"."conformity_events_audit" ("action");
