-- W-REFJOIN — ref-display demonstration: the test_customers target table
-- plus the customer_uuid @Ref column on test_items.
-- test_customers mirrors the canonical entity shape (uuid v7 primary key,
-- audit column group, soft delete); customer_uuid is a plain nullable uuid
-- column — the display join is a read-time projection, never a physical
-- foreign key constraint (degradation honesty is structural: orphans render
-- the raw uuid text, never a wrong name).

CREATE TABLE IF NOT EXISTS "py_boilerplate"."test_customers" (
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "created_by" text NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "updated_by" text NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "ragione_sociale" varchar(255) NOT NULL,
  "codice" varchar(50),
  PRIMARY KEY ("uuid")
);

ALTER TABLE "py_boilerplate"."test_items"
  ADD COLUMN IF NOT EXISTS "customer_uuid" uuid;
