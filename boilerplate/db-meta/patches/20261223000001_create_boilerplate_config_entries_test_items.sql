-- Primebrick: Boilerplate entity tables — birth end-state consolidated.
-- The evolutionary chain (full→partial index redefinition, now()→clock_timestamp()
-- defaults, 'system' writer defaults) is folded at birth: a fresh clone must
-- never replay history. Unique indexes are partial (soft-delete aware) from
-- creation — bare `ON CONFLICT DO NOTHING` is the only compatible seed form
-- (column-list inference cannot target a partial index).

CREATE SCHEMA IF NOT EXISTS "boilerplate";

CREATE TABLE IF NOT EXISTS "boilerplate"."config_entries" (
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

CREATE UNIQUE INDEX IF NOT EXISTS "config_entries_key_uq"
  ON "boilerplate"."config_entries" ("key") WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS "boilerplate"."test_items" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "name" varchar(120) NOT NULL,
  "note" text,
  "enabled" boolean NOT NULL,
  PRIMARY KEY ("uuid")
);

CREATE UNIQUE INDEX IF NOT EXISTS "test_items_name_uq"
  ON "boilerplate"."test_items" ("name") WHERE deleted_at IS NULL;
