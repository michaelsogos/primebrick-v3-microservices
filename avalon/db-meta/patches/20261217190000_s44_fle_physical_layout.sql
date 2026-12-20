-- FLE physical doctrine alignment (ratified: dal field-write-path — secured
-- columns never live in the base row; the ext table carries sealed ciphertext):
-- 1. drop the pre-doctrine ciphertext column from the base table
ALTER TABLE storage.s3_credentials
  DROP COLUMN IF EXISTS secret_key_ciphertext;

-- 2. the ext table — sealed ciphertext physical home (CRM precedent:
--    crm.customers_pii). Row-key binding entity_uuid; null = clear-value.
CREATE TABLE IF NOT EXISTS storage.s3_credentials_pii (
  entity_uuid uuid PRIMARY KEY REFERENCES storage.s3_credentials(uuid) ON DELETE CASCADE,
  secret_key_ciphertext text
);

-- 3. lifecycle drift fix: the live CHECK predates the P5-round-4 vocabulary —
--    suspended is a ratified state and the suspend transition writes it.
ALTER TABLE storage.s3_credentials DROP CONSTRAINT IF EXISTS s3_credentials_status_check;
ALTER TABLE storage.s3_credentials ADD CONSTRAINT s3_credentials_status_check
  CHECK (status IN ('active','suspended','revoked'));
