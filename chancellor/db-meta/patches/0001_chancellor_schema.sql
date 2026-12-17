-- 0001 — chancellor schema genesis (consolidated first-install script).
-- Entity-generated DDL (primebrick-db compare, 2026-12-17) + handwritten
-- supplement for registry-external objects.
--

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE SCHEMA IF NOT EXISTS "partman";
CREATE EXTENSION IF NOT EXISTS "pg_partman" SCHEMA "partman";

-- Primebrick: entity → database patch
-- generatedAt: 2026-12-17T22:25:21.043Z

CREATE SCHEMA IF NOT EXISTS "chancellor";

CREATE TABLE IF NOT EXISTS "chancellor"."config_entries" (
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
  "reserved" boolean DEFAULT false NOT NULL,
  "group_key" varchar(100),
  PRIMARY KEY ("uuid")
);

CREATE UNIQUE INDEX IF NOT EXISTS "config_entries_key_uq" ON "chancellor"."config_entries" ("key") WHERE deleted_at IS NULL;

CREATE SCHEMA IF NOT EXISTS "chancellor";

CREATE TABLE IF NOT EXISTS "chancellor"."job_schedules" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "schedule_subject" text NOT NULL,
  "run_as" varchar(10) NOT NULL,
  "schedule_spec" text NOT NULL,
  "schedule_type" varchar(10) NOT NULL,
  "target_subject" text NOT NULL,
  "status" varchar(20) NOT NULL,
  "trigger_uuid" uuid NOT NULL,
  "armed_at" timestamptz,
  "disarmed_at" timestamptz,
  "expires_at" timestamptz,
  "next_fire_mirror_at" timestamptz,
  PRIMARY KEY ("uuid")
);

CREATE UNIQUE INDEX IF NOT EXISTS "job_schedules_schedule_subject_uq" ON "chancellor"."job_schedules" ("schedule_subject");

CREATE SCHEMA IF NOT EXISTS "chancellor";

CREATE TABLE IF NOT EXISTS "chancellor"."job_runs" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "schedule_subject" text,
  "trigger_uuid" uuid NOT NULL,
  "schedule_uuid" uuid,
  "target_subject" text,
  "run_as" varchar(10) NOT NULL,
  "status" varchar(20) NOT NULL,
  "fire_seq" int8,
  "error_code" text,
  "error_detail" text,
  "duration_ms" int8,
  "redelivery_count" int4,
  "report" jsonb,
  PRIMARY KEY ("uuid")
);

CREATE INDEX IF NOT EXISTS "job_runs_created_idx" ON "chancellor"."job_runs" ("created_at" DESC);

CREATE SCHEMA IF NOT EXISTS "chancellor";

CREATE TABLE IF NOT EXISTS "chancellor"."job_triggers" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "name" varchar(200) NOT NULL,
  "system_key" text,
  "event_subject" text,
  "filter" jsonb,
  "schedule_spec" text,
  "target_subject" text NOT NULL,
  "payload_map" jsonb,
  "run_as" varchar(20) NOT NULL,
  "suspended_at" timestamptz,
  "suspended_reason" text,
  PRIMARY KEY ("uuid")
);

CREATE UNIQUE INDEX IF NOT EXISTS "job_triggers_name_uq" ON "chancellor"."job_triggers" ("name") WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "job_triggers_system_key_uq" ON "chancellor"."job_triggers" ("system_key") WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS "chancellor"."job_triggers_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('chancellor.job_triggers_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'chancellor.job_triggers_audit';

CREATE INDEX IF NOT EXISTS "job_triggers_audit_entity_uuid_idx" ON "chancellor"."job_triggers_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "job_triggers_audit_action_idx" ON "chancellor"."job_triggers_audit" ("action");

CREATE SCHEMA IF NOT EXISTS "chancellor";

CREATE TABLE IF NOT EXISTS "chancellor"."sequences" (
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

CREATE INDEX IF NOT EXISTS "sequences_binding_key_default_from_idx" ON "chancellor"."sequences" ("binding_key", "default_from" DESC NULLS LAST) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS "chancellor"."sequences_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('chancellor.sequences_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'chancellor.sequences_audit';

CREATE INDEX IF NOT EXISTS "sequences_audit_entity_uuid_idx" ON "chancellor"."sequences_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "sequences_audit_action_idx" ON "chancellor"."sequences_audit" ("action");

CREATE SCHEMA IF NOT EXISTS "chancellor";

CREATE TABLE IF NOT EXISTS "chancellor"."sequence_counters" (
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

CREATE UNIQUE INDEX IF NOT EXISTS "sequence_counters_identity" ON "chancellor"."sequence_counters" ("sequence_uuid", "period_key", "partition_key");

-- --- Handwritten supplement ------------------------------------------------
-- Objects the entity registry does not declare:
--   - chancellor.translations — CRUD via entity route, excluded from registry by design
--   - DB-only indexes (not expressible by entity decorators today)
-- Shape mirrors the live job.translations final state, key-shape constraint
-- rewritten to the chancellor namespace.

CREATE TABLE IF NOT EXISTS chancellor.translations (
    id bigint NOT NULL,
    uuid uuid DEFAULT uuidv7() NOT NULL,
    key character varying(255) NOT NULL,
    language character varying(10) NOT NULL,
    value text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by character varying(255) NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by character varying(255) NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    deleted_at timestamp with time zone,
    deleted_by character varying(255),
    CONSTRAINT translations_pkey PRIMARY KEY (id),
    CONSTRAINT translations_uuid_uq UNIQUE (uuid),
    CONSTRAINT translations_key_shape CHECK (((key)::text ~ '^chancellor(\.[a-z0-9_]+)+$'::text)),
    CONSTRAINT translations_language_supported_chk CHECK (((language)::text = ANY ((ARRAY['en-GB'::character varying, 'en-US'::character varying, 'it-IT'::character varying, 'fr-FR'::character varying, 'es-ES'::character varying, 'de-DE'::character varying, 'pt-PT'::character varying])::text[])))
);

CREATE SEQUENCE IF NOT EXISTS chancellor.translations_id_seq;
ALTER SEQUENCE chancellor.translations_id_seq OWNED BY chancellor.translations.id;
ALTER TABLE ONLY chancellor.translations ALTER COLUMN id SET DEFAULT nextval('chancellor.translations_id_seq'::regclass);

CREATE UNIQUE INDEX IF NOT EXISTS translations_key_language_uidx ON chancellor.translations USING btree (key, language) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS translations_language_idx ON chancellor.translations USING btree (language) WHERE (deleted_at IS NULL);

CREATE INDEX IF NOT EXISTS job_runs_schedule_idx ON chancellor.job_runs USING btree (schedule_subject);
CREATE INDEX IF NOT EXISTS job_runs_status_idx ON chancellor.job_runs USING btree (status);
CREATE INDEX IF NOT EXISTS job_schedules_status_idx ON chancellor.job_schedules USING btree (status);
