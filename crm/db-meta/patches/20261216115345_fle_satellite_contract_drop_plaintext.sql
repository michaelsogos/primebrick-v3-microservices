-- Primebrick: FLE satellite contract — drop the plaintext base columns
-- after verified migration (M5.0).
-- Pre-conditions verified before authoring this patch:
--   1. every customer_contacts/local_addresses row carries its ext row in
--      the _pii artifact (coverage 100%, soft-deleted rows included);
--   2. decrypted reads match the pre-migration plaintext verbatim on the
--      live-row sample (23 rows × every column, lat/lng exact numerics);
--   3. the write-path seals new writes into ext since the expand patch.
-- The plaintext copies dropped here are the LAST plaintext persistence of
-- the satellite personal data — their sealed form is already the system
-- of record.

ALTER TABLE "crm"."customer_contacts" DROP COLUMN IF EXISTS "value";
ALTER TABLE "crm"."customer_contacts" DROP COLUMN IF EXISTS "label";

ALTER TABLE "crm"."local_addresses" DROP COLUMN IF EXISTS "street";
ALTER TABLE "crm"."local_addresses" DROP COLUMN IF EXISTS "street2";
ALTER TABLE "crm"."local_addresses" DROP COLUMN IF EXISTS "postal_code";
ALTER TABLE "crm"."local_addresses" DROP COLUMN IF EXISTS "city";
ALTER TABLE "crm"."local_addresses" DROP COLUMN IF EXISTS "province";
ALTER TABLE "crm"."local_addresses" DROP COLUMN IF EXISTS "country";
ALTER TABLE "crm"."local_addresses" DROP COLUMN IF EXISTS "lat";
ALTER TABLE "crm"."local_addresses" DROP COLUMN IF EXISTS "lng";
