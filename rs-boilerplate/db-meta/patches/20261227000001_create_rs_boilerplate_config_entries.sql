-- Primebrick: config_entries — the service config table. All runtime config
-- lives here (env policy: only DATABASE_URL comes from env). Mirror of the
-- py/TS boilerplate shape: uuid v7 primary keys, audit column group stamped
-- by the governed write path, soft delete.

CREATE SCHEMA IF NOT EXISTS "rs_boilerplate";

CREATE TABLE IF NOT EXISTS "rs_boilerplate"."config_entries" (
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "created_by" text NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "updated_by" text NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "key" varchar(100) NOT NULL,
  "value" text,
  "type" varchar(50) NOT NULL DEFAULT 'string',
  "type_config" text,
  "label_key" varchar(100),
  "description_key" varchar(100),
  "reserved" boolean NOT NULL DEFAULT false,
  "group_key" varchar(100),
  PRIMARY KEY ("uuid")
);

CREATE UNIQUE INDEX IF NOT EXISTS "config_entries_key_uq" ON "rs_boilerplate"."config_entries" ("key");
