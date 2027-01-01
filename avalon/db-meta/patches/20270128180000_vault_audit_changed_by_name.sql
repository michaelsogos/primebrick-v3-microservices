-- Primebrick W3.5-D substrate repair: the frozen write-time attribution
-- column `changed_by_name` is part of the platform audit contract (the read
-- path prefers it over the live join — it survives actor-profile erasure BY
-- DESIGN). The audit tables of the vault schema + avalon.share_links_audit
-- never received it — every audit INSERT carrying the column dies silently
-- in the fire-and-forget catch (the exact death class measured platform-wide
-- 2026-12-30, repaired for public/system in lancelot patch
-- 20261230101000 — this is the specular per-schema patch the cross-lane
-- doctrine of the same day mandates for every service).
--
-- Measured gap inventory 2027-01-01 (iam-lane, W3.5-D): vault.entries_audit,
-- vault.user_keys_audit, vault.sequences_audit, avalon.share_links_audit
-- missing the column — audit writes to them zero since birth.
-- blaise.sequences_audit carries the same gap: compliance-lane territory,
-- ledgered for the owner, not repaired here.
--
-- IF NOT EXISTS: idempotent by construction.

ALTER TABLE "vault"."entries_audit" ADD COLUMN IF NOT EXISTS "changed_by_name" text;
ALTER TABLE "vault"."user_keys_audit" ADD COLUMN IF NOT EXISTS "changed_by_name" text;
ALTER TABLE "vault"."sequences_audit" ADD COLUMN IF NOT EXISTS "changed_by_name" text;
ALTER TABLE "avalon"."share_links_audit" ADD COLUMN IF NOT EXISTS "changed_by_name" text;
