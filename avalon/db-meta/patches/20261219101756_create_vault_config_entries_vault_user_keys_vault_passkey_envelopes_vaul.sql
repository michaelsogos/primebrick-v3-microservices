-- Primebrick: entity → database patch
-- generatedAt: 2026-12-19T10:17:56.862Z

CREATE SCHEMA IF NOT EXISTS "vault";

CREATE TABLE IF NOT EXISTS "vault"."config_entries" (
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

CREATE UNIQUE INDEX IF NOT EXISTS "config_entries_key_uq" ON "vault"."config_entries" ("key") WHERE deleted_at IS NULL;

CREATE SCHEMA IF NOT EXISTS "vault";

CREATE TABLE IF NOT EXISTS "vault"."user_keys" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "user_uuid" uuid DEFAULT uuidv7() NOT NULL,
  "owner_username" varchar(255) NOT NULL,
  "argon2_salt" text NOT NULL,
  "argon2_params" text NOT NULL,
  "password_envelope" text NOT NULL,
  "rsa_pubkey" text NOT NULL,
  "rsa_privkey_envelope" text NOT NULL,
  "key_version" integer DEFAULT 1 NOT NULL,
  "status" varchar(32) DEFAULT 'active' NOT NULL,
  PRIMARY KEY ("uuid")
);

CREATE UNIQUE INDEX IF NOT EXISTS "user_keys_user_uuid_uq" ON "vault"."user_keys" ("user_uuid") WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS "vault"."user_keys_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('vault.user_keys_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'vault.user_keys_audit';

CREATE INDEX IF NOT EXISTS "user_keys_audit_entity_uuid_idx" ON "vault"."user_keys_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "user_keys_audit_action_idx" ON "vault"."user_keys_audit" ("action");

CREATE SCHEMA IF NOT EXISTS "vault";

CREATE TABLE IF NOT EXISTS "vault"."passkey_envelopes" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "user_uuid" uuid NOT NULL,
  "credential_id" text NOT NULL,
  "envelope" text NOT NULL,
  "label" varchar(120),
  PRIMARY KEY ("uuid")
);

CREATE SCHEMA IF NOT EXISTS "vault";

CREATE TABLE IF NOT EXISTS "vault"."entries" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "owner_user_uuid" uuid NOT NULL,
  "scope" varchar(16) DEFAULT 'personal' NOT NULL,
  "entry_type" varchar(32) NOT NULL,
  "ciphertext" text NOT NULL,
  "cek_envelope" text NOT NULL,
  "entry_revision" integer DEFAULT 1 NOT NULL,
  PRIMARY KEY ("uuid")
);

CREATE TABLE IF NOT EXISTS "vault"."entries_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('vault.entries_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'vault.entries_audit';

CREATE INDEX IF NOT EXISTS "entries_audit_entity_uuid_idx" ON "vault"."entries_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "entries_audit_action_idx" ON "vault"."entries_audit" ("action");

CREATE SCHEMA IF NOT EXISTS "vault";

CREATE TABLE IF NOT EXISTS "vault"."sequences" (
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

CREATE INDEX IF NOT EXISTS "sequences_binding_key_default_from_idx" ON "vault"."sequences" ("binding_key", "default_from" DESC NULLS LAST) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS "vault"."sequences_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('vault.sequences_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'vault.sequences_audit';

CREATE INDEX IF NOT EXISTS "sequences_audit_entity_uuid_idx" ON "vault"."sequences_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "sequences_audit_action_idx" ON "vault"."sequences_audit" ("action");

CREATE SCHEMA IF NOT EXISTS "vault";

CREATE TABLE IF NOT EXISTS "vault"."sequence_counters" (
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

CREATE UNIQUE INDEX IF NOT EXISTS "sequence_counters_identity" ON "vault"."sequence_counters" ("sequence_uuid", "period_key", "partition_key");
