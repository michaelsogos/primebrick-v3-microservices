-- Primebrick: Boilerplate sequences family — birth end-state consolidated.
-- Byte-mirror of the TypeScript canonical patch 20261223000002 (the sequences
-- table shape is language-neutral: the python sequence_runtime consumes these
-- exact columns) with ONE deliberate divergence, ledgered in
-- arch-polyglot-python-microservices.md W-SEQ.1: the partman registration is
-- defensive. partman keeps state in partman.part_config OUTSIDE this schema —
-- in the shared dev schema several py_boilerplate implementations (ts/py/rs)
-- register the same parent_table and the unguarded create_parent fails with
-- duplicate key (measured live: the TS patch row is `failed` in the dev ledger
-- for exactly this reason). The DO guard makes the registration idempotent;
-- in production each clone owns its schema and the guard is inert.
-- Folds: revive spec columns varchar(40) at birth ('until <RFC3339>' instant
-- literals need 35 chars), audit attribution snapshot changed_by_name at
-- birth (frozen write-time display_name — erasure removes the person, never
-- their operational signature, CGUE C-484/24 + art. 17(3)(b)(e) GDPR).
-- NOTE: CREATE INDEX at birth is plain/transactional — CONCURRENTLY exists
-- for live-table surgery and cannot run inside a migration transaction.

CREATE SCHEMA IF NOT EXISTS "py_boilerplate";

CREATE TABLE IF NOT EXISTS "py_boilerplate"."sequences" (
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

CREATE TABLE IF NOT EXISTS "py_boilerplate"."sequences_audit" (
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

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM partman.part_config WHERE parent_table = 'py_boilerplate.sequences_audit') THEN
    PERFORM partman.create_parent('py_boilerplate.sequences_audit', 'changed_at', '1 month', 'range');
  END IF;
END $$;
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'py_boilerplate.sequences_audit';

CREATE INDEX IF NOT EXISTS "sequences_audit_entity_uuid_idx" ON "py_boilerplate"."sequences_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "sequences_audit_action_idx" ON "py_boilerplate"."sequences_audit" ("action");
CREATE INDEX IF NOT EXISTS "sequences_binding_key_default_from_idx" ON "py_boilerplate"."sequences" ("binding_key", "default_from" DESC NULLS LAST) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS "py_boilerplate"."sequence_counters" (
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

CREATE UNIQUE INDEX IF NOT EXISTS "sequence_counters_identity" ON "py_boilerplate"."sequence_counters" ("sequence_uuid", "period_key", "partition_key");
