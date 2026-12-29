-- Primebrick: entity table — boilerplate.test_items.
-- Mirror of the canonical boilerplate shape (py-boilerplate
-- 20261215000001): audit group stamped by the governed write path, soft
-- delete, uuid v7 primary key, domain columns in declaration order.
-- Physical divergence from the TS reference inherited from the python
-- mirror doctrine: uuid-keyed, NO surrogate id column.

CREATE TABLE IF NOT EXISTS "boilerplate"."test_items" (
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "created_by" text NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "updated_by" text NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "name" varchar(120) NOT NULL,
  "note" text,
  "enabled" boolean NOT NULL DEFAULT true,
  PRIMARY KEY ("uuid")
);

CREATE UNIQUE INDEX IF NOT EXISTS "test_items_name_uq" ON "boilerplate"."test_items" ("name");
