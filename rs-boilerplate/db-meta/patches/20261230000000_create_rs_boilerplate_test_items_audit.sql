-- Primebrick: audit trail — boilerplate.test_items_audit (RS-P4).
-- Physical template byte-mirror of the canonical audit birth shape
-- (boilerplate sequences_audit, 20261223000002): RANGE-partitioned on
-- changed_at through pg_partman, composite PK (uuid, changed_at), the
-- write-time frozen attribution snapshot changed_by_name at birth
-- (erasure removes the person, never their operational signature,
-- CGUE C-484/24 + art. 17(3)(b)(e) GDPR). partman keeps state in
-- partman.part_config OUTSIDE this schema — a schema drop does not
-- clean it (lesson ledgered in bedivere's birth).

CREATE TABLE IF NOT EXISTS "boilerplate"."test_items_audit" (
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

SELECT partman.create_parent('boilerplate.test_items_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'boilerplate.test_items_audit';

CREATE INDEX IF NOT EXISTS "test_items_audit_entity_uuid_idx" ON "boilerplate"."test_items_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "test_items_audit_action_idx" ON "boilerplate"."test_items_audit" ("action");
