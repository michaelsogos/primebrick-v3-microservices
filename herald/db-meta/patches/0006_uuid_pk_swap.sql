-- Primebrick: herald uuid phase 4+5 — uuid becomes the PRIMARY KEY.
-- DROP COLUMN id removes the legacy PK constraint, the identity clause and
-- the owned sequence in one shot. ADD PRIMARY KEY (uuid) names the new
-- constraint <table>_pkey automatically. The now-redundant *_uuid_uq
-- indexes drop (PK enforces uniqueness). sender_log.entity_id drops —
-- entity_uuid is the only polymorphic ref (all rows were NULL anyway).
-- No physical FKs exist in this schema — nothing else to rewire.

ALTER TABLE "herald"."providers" DROP COLUMN "id";
ALTER TABLE "herald"."providers" ADD PRIMARY KEY ("uuid");
DROP INDEX "herald"."providers_uuid_uq";

ALTER TABLE "herald"."email_templates" DROP COLUMN "id";
ALTER TABLE "herald"."email_templates" ADD PRIMARY KEY ("uuid");
DROP INDEX "herald"."email_templates_uuid_uq";

ALTER TABLE "herald"."config_entries" DROP COLUMN "id";
ALTER TABLE "herald"."config_entries" ADD PRIMARY KEY ("uuid");
DROP INDEX "herald"."config_entries_uuid_uq";

ALTER TABLE "herald"."sender_log" DROP COLUMN "id";
ALTER TABLE "herald"."sender_log" DROP COLUMN "entity_id";
ALTER TABLE "herald"."sender_log" ADD PRIMARY KEY ("uuid");
DROP INDEX "herald"."sender_log_uuid_uq";
