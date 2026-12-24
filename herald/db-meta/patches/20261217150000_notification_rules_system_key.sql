-- Primebrick: entity → database patch
-- pb:segments
-- S3 — product-default reconcile anchor (arch-notification-system):
-- `system_key` is written ONLY by the boot reconcile on code-declared
-- product-default rules — NULL on user-authored rows. Unique among live
-- rows only: the soft-deleted tombstone is the never-resurrect enforcement
-- and must never collide. Canonical SQL scoped out of the db:meta:compare
-- output (the mixed generated patch also carried pre-lane inherited drift
-- — providers_pii/crypto_keys/config_entries.reserved — triaged as another
-- lane's concern in S1, deliberately NOT shipped here).

ALTER TABLE "herald"."notification_rules" ADD COLUMN IF NOT EXISTS "system_key" varchar(150);
-- pb:begin-no-transaction
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "notification_rules_system_key_uq" ON "herald"."notification_rules" ("system_key") WHERE deleted_at IS NULL;
-- pb:end-no-transaction
