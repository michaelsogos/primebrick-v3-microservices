-- Primebrick: FLE consents contract — drop the plaintext ip/user_agent
-- base columns (M5.0 matrix v3: secured opaque/cold, legal-proof rows,
-- no personal_data marker).
-- Pre-conditions: customer_consents carries ZERO rows in dev (census
-- 2026-12-16) — no data migration was required; the expand patch
-- 20261216124537 created the customer_consents_pii artifact.

ALTER TABLE "crm"."customer_consents" DROP COLUMN IF EXISTS "ip";
ALTER TABLE "crm"."customer_consents" DROP COLUMN IF EXISTS "user_agent";
