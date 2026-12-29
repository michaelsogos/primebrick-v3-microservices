-- Primebrick: @ReasonOf companion dict-shape reconciliation (W-RSN.2).
-- The W-RSN.1 patch (20261230000000) created the companion tables as a
-- hand-built approximation — sufficient for the write-path enforcement
-- reads, but missing the DictEntityBase business shape the reference
-- auto-derivation produces (meta/reason-companions.ts + DictEntityBase):
--
--   code     varchar(50) NOT NULL UNIQUE — the stable business key every
--            dict row carries (the administration surface addresses rows
--            by code; the create validators mandate it);
--   version  int4 NOT NULL DEFAULT 1     — the optimistic-concurrency
--            column of the Auditable group, mandatory on every update.
--
-- Migration-style, row-preserving, idempotent throughout: columns added
-- nullable-then-backfilled so existing dev seeds survive; re-application
-- is a no-op at every step.

ALTER TABLE "py_boilerplate"."test_items_deleted_at_reasons" ADD COLUMN IF NOT EXISTS "code" varchar(50);
ALTER TABLE "py_boilerplate"."test_items_deleted_at_reasons" ADD COLUMN IF NOT EXISTS "version" int4 NOT NULL DEFAULT 1;
ALTER TABLE "py_boilerplate"."test_items_deleted_at_reason_graphs" ADD COLUMN IF NOT EXISTS "code" varchar(50);
ALTER TABLE "py_boilerplate"."test_items_deleted_at_reason_graphs" ADD COLUMN IF NOT EXISTS "version" int4 NOT NULL DEFAULT 1;

-- backfill pre-existing rows with a deterministic legacy key derived from
-- the row identity (43 chars — inside the varchar(50) pin); rows created
-- after the shape reconciliation always carry an explicit code.
UPDATE "py_boilerplate"."test_items_deleted_at_reasons" SET "code" = 'legacy-' || "uuid"::text WHERE "code" IS NULL;
UPDATE "py_boilerplate"."test_items_deleted_at_reason_graphs" SET "code" = 'legacy-' || "uuid"::text WHERE "code" IS NULL;

ALTER TABLE "py_boilerplate"."test_items_deleted_at_reasons" ALTER COLUMN "code" SET NOT NULL;
ALTER TABLE "py_boilerplate"."test_items_deleted_at_reason_graphs" ALTER COLUMN "code" SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "test_items_deleted_at_reasons_code_key" ON "py_boilerplate"."test_items_deleted_at_reasons" ("code");
CREATE UNIQUE INDEX IF NOT EXISTS "test_items_deleted_at_reason_graphs_code_key" ON "py_boilerplate"."test_items_deleted_at_reason_graphs" ("code");

-- uuid applicative-identity default alignment: dev databases where the
-- W-RSN.1 spec fixture won the CREATE TABLE IF NOT EXISTS race carry tables
-- WITHOUT the uuidv7() generation the canonical shape pins — the patch
-- re-asserts it idempotently, so both ancestries converge to the same
-- physical truth (a no-op where the canonical patch created the tables).
ALTER TABLE "py_boilerplate"."test_items_deleted_at_reasons" ALTER COLUMN "uuid" SET DEFAULT uuidv7();
ALTER TABLE "py_boilerplate"."test_items_deleted_at_reason_graphs" ALTER COLUMN "uuid" SET DEFAULT uuidv7();
