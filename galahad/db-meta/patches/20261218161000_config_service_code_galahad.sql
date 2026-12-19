-- Galahad rename — service_code config row migration (companion of
-- 20261218160000_move_schema_to_galahad.sql). The seed patch inserted
-- 'kms' truthfully — that WAS the service code then; this update is the
-- rename, applied after the schema move so the row is addressable as
-- galahad.config_entries in every world (dev renamed manually, fresh
-- installs moved by the companion patch). Idempotent by construction.

UPDATE "galahad"."config_entries" SET "value" = 'galahad', "updated_by" = 'system' WHERE "key" = 'service_code';
