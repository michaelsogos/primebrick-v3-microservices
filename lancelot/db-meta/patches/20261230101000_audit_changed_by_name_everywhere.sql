-- Primebrick R3.6a-repair: the frozen write-time attribution column
-- `changed_by_name` is part of the platform audit contract (AuditLogEntity
-- declares it, the read path prefers it over the live join — it survives
-- actor-profile erasure BY DESIGN). The physical audit tables never received
-- it except user_profiles_audit — every audit INSERT carrying the column
-- died silently in the fire-and-forget catch. Measured 2026-12-30:
-- platform audit writes for shared entities have been zero since ~2026-11-20.
--
-- IF NOT EXISTS: idempotent by construction — tables that already carry the
-- column (user_profiles_audit, machine_profiles_audit) are untouched.

ALTER TABLE "public"."organizations_audit" ADD COLUMN IF NOT EXISTS "changed_by_name" text;
ALTER TABLE "public"."role_mappings_audit" ADD COLUMN IF NOT EXISTS "changed_by_name" text;
ALTER TABLE "public"."team_members_audit" ADD COLUMN IF NOT EXISTS "changed_by_name" text;
ALTER TABLE "public"."teams_audit" ADD COLUMN IF NOT EXISTS "changed_by_name" text;
ALTER TABLE "public"."user_profiles_audit" ADD COLUMN IF NOT EXISTS "changed_by_name" text;
ALTER TABLE "system"."config_entries_audit" ADD COLUMN IF NOT EXISTS "changed_by_name" text;
ALTER TABLE "system"."sequences_audit" ADD COLUMN IF NOT EXISTS "changed_by_name" text;
