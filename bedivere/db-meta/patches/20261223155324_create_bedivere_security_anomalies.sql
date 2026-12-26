-- Primebrick: entity → database patch
-- generatedAt: 2026-12-23T15:53:24.707Z
-- amended-pre-signing 2026-12-23: changed_by_name folded into the audit table
-- — the generator emits audit tables WITHOUT the attribution snapshot column
-- while entity-service.ts:645 writes it UNCONDITIONALLY (runtime-breaking).
-- Generator drift ledgered as platform debt in the security plan.

CREATE SCHEMA IF NOT EXISTS "bedivere";

CREATE TABLE IF NOT EXISTS "bedivere"."security_anomalies" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "anomaly_type" varchar(40) NOT NULL,
  "severity" varchar(10) NOT NULL,
  "evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "actor" text,
  "ip" varchar(45),
  "subject" text,
  "service_code" varchar(40),
  "detected_at" timestamptz NOT NULL,
  PRIMARY KEY ("uuid")
);

CREATE TABLE IF NOT EXISTS "bedivere"."security_anomalies_audit" (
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

SELECT partman.create_parent('bedivere.security_anomalies_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'bedivere.security_anomalies_audit';

CREATE INDEX IF NOT EXISTS "security_anomalies_audit_entity_uuid_idx" ON "bedivere"."security_anomalies_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "security_anomalies_audit_action_idx" ON "bedivere"."security_anomalies_audit" ("action");
