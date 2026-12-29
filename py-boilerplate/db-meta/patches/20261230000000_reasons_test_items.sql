-- Primebrick: @ReasonOf companion surface (W-RSN.1) — test_items_deleted_at.
-- Mirror of the reference auto-derived reason-companion shape
-- (reason-companions.ts): the write-path enforcement reads these tables to
-- resolve the reason mandate of every delete/restore transition.
--
-- Two companion tables per @ReasonOf binding, exactly the reference anatomy:
--   {table}_{field}_reasons        — the L2 vocabulary: the human-meaningful
--                                    label_keys a transition reason may carry;
--   {table}_{field}_reason_graphs  — the L1 graph: rows ARE the graph, `sort`
--                                    IS precedence — first matching active row
--                                    wins, null condition is the catch-all;
--                                    value jsonb fixes the verdict
--                                    (fixed/ask/none semantics).
-- The physical reason column on the base table carries the stamped label_key
-- in the same statement as the transition — auto-nulled when the watched
-- field transitions without a riding reason.
--
-- Vocabulary rows are USER DATA, never infrastructure: the patch creates the
-- structural surface only — brick authors (and the demonstration seeds) own
-- the rows. Empty graph = verdict none = reasons refused but never required:
-- the absence of a graph row mandates nothing.

CREATE SCHEMA IF NOT EXISTS "py_boilerplate";

ALTER TABLE "py_boilerplate"."test_items" ADD COLUMN IF NOT EXISTS "deleted_at_reason" varchar(100);

CREATE TABLE IF NOT EXISTS "py_boilerplate"."test_items_deleted_at_reasons" (
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "sort" int4 NOT NULL DEFAULT 0,
  "label_key" varchar(100) NOT NULL,
  "created_at" timestamptz DEFAULT now(),
  "created_by" varchar(120),
  "updated_at" timestamptz DEFAULT now(),
  "updated_by" varchar(120),
  "deleted_at" timestamptz,
  "deleted_by" varchar(120),
  PRIMARY KEY ("uuid")
);

CREATE TABLE IF NOT EXISTS "py_boilerplate"."test_items_deleted_at_reason_graphs" (
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "sort" int4 NOT NULL DEFAULT 0,
  "condition" jsonb,
  "value" jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now(),
  "created_by" varchar(120),
  "updated_at" timestamptz DEFAULT now(),
  "updated_by" varchar(120),
  "deleted_at" timestamptz,
  "deleted_by" varchar(120),
  PRIMARY KEY ("uuid")
);
