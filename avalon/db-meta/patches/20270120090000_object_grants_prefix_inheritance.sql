-- S-GRANTS slice (feature-drive-file-explorer) — grant target algebra per the
-- ratified ACL model (user verbatim 2026-12-20, BINDING):
--
-- A grant attaches to exactly ONE of:
--   - object_uuid                    — a single file
--   - (namespace_uuid, prefix)       — a virtual folder inside a namespace
--
-- Folders are virtual key prefixes, never entities (P2 ratified at the drive
-- root): the grant attaches to the prefix string itself, and inheritance is
-- resolved AT ACCESS TIME — the effective rights of an object are the additive
-- union of its object grants plus the grants on every ancestor prefix of its
-- key ('' = namespace root included). Nothing is copied: a file created later
-- inside a shared folder inherits automatically; moving it out severs the
-- inheritance — both consequences of resolving against the live key.
--
-- grantee_type vocabulary (16 chars): user / org / team — NEVER role: RBAC
-- decides capabilities, ACL decides rows, the systems are orthogonal pure.
-- 'team' is in the vocabulary today but membership resolution activates only
-- when the orgs lane ships team membership — rows can be written, they simply
-- resolve to nothing until then (documented ratifica).
--
-- The pre-existing unique (object_uuid, grantee_type, grantee_id) cannot
-- express prefix targets (object_uuid NULL) — it is replaced by two partial
-- uniques, one per target shape, both live-row scoped as before.

ALTER TABLE "avalon"."object_grants" ALTER COLUMN "object_uuid" DROP NOT NULL;
ALTER TABLE "avalon"."object_grants" ADD COLUMN IF NOT EXISTS "namespace_uuid" uuid NULL;
ALTER TABLE "avalon"."object_grants" ADD COLUMN IF NOT EXISTS "prefix" text NULL;

ALTER TABLE "avalon"."object_grants" ADD CONSTRAINT "object_grants_target_xor_chk" CHECK (
  ("object_uuid" IS NOT NULL AND "namespace_uuid" IS NULL AND "prefix" IS NULL)
  OR
  ("object_uuid" IS NULL AND "namespace_uuid" IS NOT NULL AND "prefix" IS NOT NULL)
);

DROP INDEX IF EXISTS "avalon"."object_grants_live_uq";
CREATE UNIQUE INDEX IF NOT EXISTS "object_grants_live_object_uq" ON "avalon"."object_grants" ("object_uuid", "grantee_type", "grantee_id") WHERE "object_uuid" IS NOT NULL AND "deleted_at" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "object_grants_live_prefix_uq" ON "avalon"."object_grants" ("namespace_uuid", "prefix", "grantee_type", "grantee_id") WHERE "object_uuid" IS NULL AND "deleted_at" IS NULL;
