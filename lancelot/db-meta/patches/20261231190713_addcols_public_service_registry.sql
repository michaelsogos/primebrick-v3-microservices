-- Primebrick: entity → database patch
-- generatedAt: 2026-12-31T19:07:13.409Z
--
-- wave-4 certification consumption (arch-module-certification §11.5): the
-- lifecycle subscriber verifies brick-runtime certificates + payload proofs
-- offline at service.register; the verdict persists here.
--   certified             — true only on mathematically verified proof
--   certification_detail  — evidence jsonb (module/fingerprint/generation/
--                           verified_at) or the unverifiable discrimination;
--                           null for honest observe-mode absence
--
-- Curated scope note: the compare drift on user_mfa_factors.totp_secret_encrypted
-- (auth-lane territory, pre-existing, requires-review class) is deliberately
-- NOT carried by this patch — it ships with its owner, not swept into an
-- unrelated certification migration.

ALTER TABLE "public"."service_registry" ADD COLUMN IF NOT EXISTS "certified" boolean DEFAULT false NOT NULL;
ALTER TABLE "public"."service_registry" ADD COLUMN IF NOT EXISTS "certification_detail" jsonb;
