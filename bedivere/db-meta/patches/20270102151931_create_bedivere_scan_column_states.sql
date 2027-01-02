-- Primebrick: entity → database patch
-- generatedAt: 2027-01-02T15:19:31.815Z
-- amended-pre-signing 2027-01-02: (1) changed_by_name folded into the audit table
-- — same generator drift ledgered in the security plan (entity-service writes it
-- UNCONDITIONALLY); (2) partial unique index on the natural key — soft-delete-aware
-- so a retired column never blocks a same-named re-discovery; (3) operational
-- (service_code, entity) lookup index for the scan-plan reads.

CREATE SCHEMA IF NOT EXISTS "bedivere";

CREATE TABLE IF NOT EXISTS "bedivere"."scan_column_states" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "service_code" varchar(40) NOT NULL,
  "entity" varchar(80) NOT NULL,
  "column_name" varchar(80) NOT NULL,
  "status" varchar(24) NOT NULL,
  "suspected_type" varchar(40),
  "evidence_grade" varchar(20),
  "scan_rate" int4 DEFAULT 1 NOT NULL,
  "consecutive_clean" int4 DEFAULT 0 NOT NULL,
  "writes_seen" int8 DEFAULT 0 NOT NULL,
  "hits" int4 DEFAULT 0 NOT NULL,
  "last_scan_at" timestamptz,
  "last_hit_at" timestamptz,
  "exempt_reason" text,
  "exempt_actor" text,
  "exempt_at" timestamptz,
  PRIMARY KEY ("uuid")
);

CREATE TABLE IF NOT EXISTS "bedivere"."scan_column_states_audit" (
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

SELECT partman.create_parent('bedivere.scan_column_states_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'bedivere.scan_column_states_audit';

CREATE INDEX IF NOT EXISTS "scan_column_states_audit_entity_uuid_idx" ON "bedivere"."scan_column_states_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "scan_column_states_audit_action_idx" ON "bedivere"."scan_column_states_audit" ("action");

-- Natural-key uniqueness, soft-delete-aware: one live row per
-- (service, entity, column) — a retired (soft-deleted) row never blocks
-- the re-discovery of a same-named column after schema evolution.
CREATE UNIQUE INDEX IF NOT EXISTS "scan_column_states_natural_key_live_idx"
  ON "bedivere"."scan_column_states" ("service_code", "entity", "column_name")
  WHERE "deleted_at" IS NULL;

-- The scan-plan read path: all live states of one entity in one probe.
CREATE INDEX IF NOT EXISTS "scan_column_states_entity_live_idx"
  ON "bedivere"."scan_column_states" ("service_code", "entity")
  WHERE "deleted_at" IS NULL;
