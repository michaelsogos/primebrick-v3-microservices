-- Primebrick W2-repair: the physical audit table `user_invitations_audit`
-- is MISSING on databases initialized before the init script grew it (the
-- init migration is immutable — it never re-runs). The invitation entity
-- still declares @AuditTrail, so every audit INSERT on invitations dies in
-- the fire-and-forget catch — measured in postgres logs 2026-12-30/2027-01-02
-- (`relation "public.user_invitations_audit" does not exist`): the audit
-- evidence of the whole invitation plane has been silently lost. Same
-- defect class as 20261230101000_audit_changed_by_name_everywhere.
--
-- Shape mirrors the post-migration `user_profiles_audit` (uuid v7 default,
-- no surrogate id / entity_id, changed_by_name frozen attribution).
-- CREATE TABLE IF NOT EXISTS: idempotent — databases that already carry
-- the table are untouched.

CREATE TABLE IF NOT EXISTS "public"."user_invitations_audit" (
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "changed_by_name" text,
  CONSTRAINT "user_invitations_audit_pkey" PRIMARY KEY ("uuid", "changed_at")
);

CREATE INDEX IF NOT EXISTS "user_invitations_audit_entity_uuid_idx" ON "public"."user_invitations_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "user_invitations_audit_action_idx" ON "public"."user_invitations_audit" ("action");
