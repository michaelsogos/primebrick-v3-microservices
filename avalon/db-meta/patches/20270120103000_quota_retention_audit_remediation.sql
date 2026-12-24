-- Remediation for 20270120100000_quota_retention_policies.sql (grandfathered via
-- seed_audit_exempt — shipped, signed, uneditable): the seed created the policy
-- tables WITHOUT their @AuditTrail companions and wrote the singleton rows
-- without audit rows. This patch (1) creates the missing audit tables in the
-- canonical partman shape (transcribed from 20261214220000_s43) and (2) backfills
-- the INSERT audit rows reconstructed from the live seed rows themselves —
-- environment-independent: changed_at/delta are read from the parent row, so
-- every database records the truth of its own seed event.

CREATE TABLE IF NOT EXISTS "avalon"."quota_policies_audit" (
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

SELECT partman.create_parent('avalon.quota_policies_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'avalon.quota_policies_audit';

CREATE INDEX IF NOT EXISTS "quota_policies_audit_entity_uuid_idx" ON "avalon"."quota_policies_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "quota_policies_audit_action_idx" ON "avalon"."quota_policies_audit" ("action");

CREATE TABLE IF NOT EXISTS "avalon"."retention_policies_audit" (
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

SELECT partman.create_parent('avalon.retention_policies_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'avalon.retention_policies_audit';

CREATE INDEX IF NOT EXISTS "retention_policies_audit_entity_uuid_idx" ON "avalon"."retention_policies_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "retention_policies_audit_action_idx" ON "avalon"."retention_policies_audit" ("action");

-- Audit backfill — one INSERT row per seeded singleton, reconstructed from the
-- live parent row: changed_at is the row's own created_at (the true instant of
-- the seed write in THIS database), delta is the full-row snapshot in the audit
-- writer's {"field": {"new": value}} shape. Deterministic uuids + ON CONFLICT
-- make reapplication a no-op.
INSERT INTO "avalon"."retention_policies_audit" (uuid, entity_uuid, action, changed_at, changed_by, version, delta)
SELECT 'a0ebc000-0000-4000-8000-0000000000a1', r.uuid, 'INSERT', r.created_at, 'system:seed', 1,
       (SELECT jsonb_object_agg(key, jsonb_build_object('new', value)) FROM jsonb_each(to_jsonb(r)))
FROM "avalon"."retention_policies" r
WHERE r.uuid = 'a0ebc000-0000-4000-8000-000000000051'
ON CONFLICT DO NOTHING;

INSERT INTO "avalon"."quota_policies_audit" (uuid, entity_uuid, action, changed_at, changed_by, version, delta)
SELECT 'a0ebc000-0000-4000-8000-0000000000a2', r.uuid, 'INSERT', r.created_at, 'system:seed', 1,
       (SELECT jsonb_object_agg(key, jsonb_build_object('new', value)) FROM jsonb_each(to_jsonb(r)))
FROM "avalon"."quota_policies" r
WHERE r.uuid = 'a0ebc000-0000-4000-8000-000000000052'
ON CONFLICT DO NOTHING;
