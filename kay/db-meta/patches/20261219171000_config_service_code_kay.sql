-- Kay rename — service_code config row migration (companion of
-- 20261219170000_move_schema_to_kay.sql). The seed inserted 'webhook'
-- truthfully — that WAS the service code then. Idempotent by construction.

UPDATE "kay"."config_entries" SET "value" = 'kay', "updated_by" = 'system' WHERE "key" = 'service_code';
