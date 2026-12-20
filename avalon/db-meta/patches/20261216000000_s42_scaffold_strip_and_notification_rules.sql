-- S4.2 forward-only corrections (shipped patches are immutable):
--   1. drop test_items — scaffold strip (S4.1 planned debt, spec gate)
--   2. drop alert_recipients — superseded by the P6 notification-rules redesign
--      (user ratification 2026-12-14: polymorphic event × channel × target rules)
--   3. create storage.notification_rules — transcription of the P6-aligned
--      T3 artifact (storage-schema.sql), verbatim including CHECK constraints:
--      polymorphic target shape enforced at the database boundary.
-- v1 channels email/push; the target model is designed for future channels
-- (slack/teams/sms/whatsapp) without data migration.

DROP TABLE IF EXISTS storage.test_items;
DROP TABLE IF EXISTS storage.alert_recipients;

CREATE TABLE IF NOT EXISTS storage.notification_rules (
  uuid uuid PRIMARY KEY DEFAULT uuidv7(),
  event_type varchar(40) NOT NULL,
  channel varchar(16) NOT NULL,
  target_email varchar(320),
  target_user_uuid uuid,
  org_uuid uuid,
  namespace_uuid uuid REFERENCES storage.namespaces(uuid),
  perimeter varchar(16) NOT NULL DEFAULT 'any',
  enabled boolean NOT NULL DEFAULT true,
  label varchar(255),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by text NOT NULL DEFAULT 'system',
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by text NOT NULL DEFAULT 'system',
  version integer NOT NULL DEFAULT 1,
  deleted_at timestamptz,
  deleted_by text,
  CHECK (event_type IN ('quarantine_created','scan_error','quarantine_purge_imminent','quarantine_purged','asset_auto_withdrawn','credential_expiring','credential_never_used','multipart_stalled','namespace_disabled','object_uploaded','object_downloaded','object_deleted','object_purged')),
  CHECK (channel IN ('email','push')),
  CHECK ((channel = 'email' AND target_email IS NOT NULL AND target_user_uuid IS NULL) OR (channel = 'push' AND target_user_uuid IS NOT NULL AND target_email IS NULL)),
  CHECK (target_email IS NULL OR target_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  CHECK (perimeter IN ('any','public','private'))
);
CREATE INDEX IF NOT EXISTS notification_rules_match_idx ON storage.notification_rules (event_type, enabled) WHERE deleted_at IS NULL;

-- Audit trail table for notification_rules (partman-partitioned, canonical shape —
-- verbatim from the entity-generated compare output).
CREATE TABLE IF NOT EXISTS "storage"."notification_rules_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('storage.notification_rules_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'storage.notification_rules_audit';

CREATE INDEX IF NOT EXISTS "notification_rules_audit_entity_uuid_idx" ON "storage"."notification_rules_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "notification_rules_audit_action_idx" ON "storage"."notification_rules_audit" ("action");

-- P5 credential governance realignment (ratified 2026-12-15) — the live tables
-- predate it: owner_user_uuid is dropped (anti-escalation binding is
-- org/namespace-scoped, never user-owned) and the lifecycle reason columns
-- are added. Forward-only corrections, data loss accepted: no production rows.
ALTER TABLE "storage"."s3_credentials" ADD COLUMN IF NOT EXISTS "status_reason" varchar(200);
ALTER TABLE "storage"."s3_credentials" ADD COLUMN IF NOT EXISTS "deleted_at_reason" varchar(200);
ALTER TABLE "storage"."s3_credentials" DROP COLUMN IF EXISTS "owner_user_uuid";
ALTER TABLE "storage"."multipart_uploads" DROP COLUMN IF EXISTS "owner_user_uuid";
