-- FLE doctrine: @FieldSecured entities carry the system-owned write-once
-- anonymized_at audit column (auto-derived at meta collection).
ALTER TABLE storage.s3_credentials
  ADD COLUMN IF NOT EXISTS anonymized_at timestamptz NULL;
