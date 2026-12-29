-- Primebrick: entity → database patch
-- generatedAt: 2026-12-29T13:08:01.965Z

CREATE SCHEMA IF NOT EXISTS "bedivere";

CREATE TABLE IF NOT EXISTS "bedivere"."rate_limit_measurements" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "sweep_at" timestamptz NOT NULL,
  "traffic_class" varchar(20) NOT NULL,
  "active_keys" int4 NOT NULL,
  "max_count" int4 NOT NULL,
  "over_threshold_keys" int4 NOT NULL,
  "near_threshold_keys" int4 NOT NULL,
  "over_threshold_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "count_distribution" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "canonical_points" int4 NOT NULL,
  "canonical_duration_sec" int4 NOT NULL,
  PRIMARY KEY ("uuid")
);

CREATE TABLE IF NOT EXISTS "bedivere"."rate_limit_measurements_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('bedivere.rate_limit_measurements_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'bedivere.rate_limit_measurements_audit';

CREATE INDEX IF NOT EXISTS "rate_limit_measurements_audit_entity_uuid_idx" ON "bedivere"."rate_limit_measurements_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "rate_limit_measurements_audit_action_idx" ON "bedivere"."rate_limit_measurements_audit" ("action");

CREATE SCHEMA IF NOT EXISTS "bedivere";

CREATE TABLE IF NOT EXISTS "bedivere"."rate_limit_recommendations" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "verdict" varchar(30) NOT NULL,
  "period_start" timestamptz NOT NULL,
  "period_end" timestamptz NOT NULL,
  "evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "recommendation_text" text NOT NULL,
  "canonical_points" int4 NOT NULL,
  "canonical_duration_sec" int4 NOT NULL,
  "creation_reason" varchar(20) NOT NULL,
  PRIMARY KEY ("uuid")
);

CREATE TABLE IF NOT EXISTS "bedivere"."rate_limit_recommendations_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('bedivere.rate_limit_recommendations_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'bedivere.rate_limit_recommendations_audit';

CREATE INDEX IF NOT EXISTS "rate_limit_recommendations_audit_entity_uuid_idx" ON "bedivere"."rate_limit_recommendations_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "rate_limit_recommendations_audit_action_idx" ON "bedivere"."rate_limit_recommendations_audit" ("action");
