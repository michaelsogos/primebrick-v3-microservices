-- Primebrick R3.6a: machine_profiles audit companion — the machine registry
-- is auditable like every platform entity. Shape mirrors user_profiles_audit
-- exactly (measured live): plain table, never partman-partitioned — machine
-- registry writes are low-volume governance acts (provision/revoke/rotate),
-- the retention contract is the same row-level sweep the maintenance
-- executor applies to every non-registered audit table.
--
-- Schema: public — the trail lives BESIDE the audited entity (ratified
-- 2026-12-30, option A): machine_profiles is a platform-shared table written
-- through lancelot but belonging to the platform, its history is one and
-- shared, never a per-service fragment.

CREATE TABLE IF NOT EXISTS "public"."machine_profiles_audit" (
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "changed_by_name" text,
  PRIMARY KEY ("uuid", "changed_at")
);

CREATE INDEX IF NOT EXISTS "machine_profiles_audit_entity_uuid_idx" ON "public"."machine_profiles_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "machine_profiles_audit_action_idx" ON "public"."machine_profiles_audit" ("action");
