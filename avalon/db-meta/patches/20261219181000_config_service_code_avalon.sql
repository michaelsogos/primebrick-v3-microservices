-- Avalon rename — service_code config row migration (companion of
-- 20261219180000_move_schema_to_avalon.sql). The seed inserted 'storage'
-- truthfully — that WAS the service code then. Idempotent by construction.

UPDATE "avalon"."config_entries" SET "value" = 'avalon', "updated_by" = 'system' WHERE "key" = 'service_code';
