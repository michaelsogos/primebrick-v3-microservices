-- files-personal slice (feature-drive-file-explorer) — owner threading for the
-- personal explorer products.
--
-- access_tickets.owner_user_uuid: the upload ticket carries WHO minted it, so
-- the shared ingest pipeline can pin object ownership at metadata-commit time
-- (the byte leg is anonymous by design — the ticket IS the capability, and the
-- capability must remember its owner). NULL for machine/S3 ingest paths, which
-- is correct semantics: a machine upload has no human owner.
--
-- namespaces.owner_user_uuid: personal namespaces are JIT-provisioned per user
-- at first explorer access — the ownership link must be queryable and
-- enforceable, never a jsonb metadata key. NULL for platform/admin namespaces.

ALTER TABLE "avalon"."access_tickets" ADD COLUMN IF NOT EXISTS "owner_user_uuid" uuid NULL;
ALTER TABLE "avalon"."namespaces" ADD COLUMN IF NOT EXISTS "owner_user_uuid" uuid NULL;

CREATE INDEX IF NOT EXISTS "idx_namespaces_owner_user" ON "avalon"."namespaces" ("owner_user_uuid") WHERE "owner_user_uuid" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "idx_objects_owner_user" ON "avalon"."objects" ("owner_user_uuid") WHERE "owner_user_uuid" IS NOT NULL;
