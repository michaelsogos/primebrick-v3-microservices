-- Primebrick: herald S2 corrective — align notification_rules to the
-- post-0006 canonical entity shape. The genesis patch was written in the
-- pre-swap style (surrogate id PK, now() defaults); the drift checker
-- flagged the asymmetry against the entity metadata, which is the contract:
--
--   1. uuid IS the primary key — the surrogate id column drops, and with it
--      the redundant uuid_uq index (the PK enforces uniqueness).
--   2. audit timestamps default to clock_timestamp() — now() is the
--      transaction-time lie the platform replaced.
--   3. audit actors default to 'system' — write-path provenance is always
--      explicit, the default only covers seed/system writers.
--   4. domain columns carry NO database defaults — channel/language_mode
--      defaults live in the application layer (the entity declares none).
--
-- Immutable-patch doctrine: the genesis patch stays untouched; convergence
-- is a forward-only corrective.

ALTER TABLE "herald"."notification_rules" DROP COLUMN "id";
ALTER TABLE "herald"."notification_rules" ADD PRIMARY KEY ("uuid");
DROP INDEX "herald"."notification_rules_uuid_uq";

ALTER TABLE "herald"."notification_rules" ALTER COLUMN "created_at" SET DEFAULT clock_timestamp();
ALTER TABLE "herald"."notification_rules" ALTER COLUMN "updated_at" SET DEFAULT clock_timestamp();
ALTER TABLE "herald"."notification_rules" ALTER COLUMN "created_by" SET DEFAULT 'system';
ALTER TABLE "herald"."notification_rules" ALTER COLUMN "updated_by" SET DEFAULT 'system';
ALTER TABLE "herald"."notification_rules" ALTER COLUMN "channel" DROP DEFAULT;
ALTER TABLE "herald"."notification_rules" ALTER COLUMN "language_mode" DROP DEFAULT;
