-- Primebrick: entity → database patch
-- generatedAt: 2027-01-01T02:10:40.777Z
-- amended-pre-signing 2027-01-01: changed_by_name folded into the audit table
-- — the generator emits audit tables WITHOUT the attribution snapshot column
-- while entity-service.ts writes it UNCONDITIONALLY (runtime-breaking).
-- Generator drift ledgered as platform debt in the security plan.

CREATE SCHEMA IF NOT EXISTS "bedivere";

CREATE TABLE IF NOT EXISTS "bedivere"."security_incidents" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "state" varchar(30) NOT NULL,
  "title" varchar(200) NOT NULL,
  "description" text,
  "source_anomaly_uuid" uuid,
  "awareness_at" timestamptz NOT NULL,
  "authority_deadline" timestamptz NOT NULL,
  "affected_records_estimate" bigint,
  "subjects_required" boolean,
  "confirmed_at" timestamptz,
  "authority_notified_at" timestamptz,
  "subjects_notified_at" timestamptz,
  "closed_at" timestamptz,
  PRIMARY KEY ("uuid")
);

CREATE TABLE IF NOT EXISTS "bedivere"."security_incidents_audit" (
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

SELECT partman.create_parent('bedivere.security_incidents_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'bedivere.security_incidents_audit';

CREATE INDEX IF NOT EXISTS "security_incidents_audit_entity_uuid_idx" ON "bedivere"."security_incidents_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "security_incidents_audit_action_idx" ON "bedivere"."security_incidents_audit" ("action");
