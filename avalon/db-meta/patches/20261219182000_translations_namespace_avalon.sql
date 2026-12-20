-- Avalon rename — brick-owned translation namespace migration. The brick owns
-- the `<brick>.` i18n namespace by doctrine (the brick name IS the namespace):
-- keys follow the identity. ORDER IS LOAD-BEARING (kay lesson R.16): the stale
-- constraint must drop first, keys rewrite while unconstrained, and the new
-- ^avalon shape validates last — any other order re-validates the wrong shape
-- against mid-migration rows and fails loud.
--
-- SCOPE NOTE: keys are storage.* (8-char prefix incl. dot) — substring from 9.
-- access.system.storage.* keys are NOT here: those derive from the UI path
-- /system/storage (domain vocabulary — the user-facing feature address),
-- never from the brick identity, so they do not migrate.

ALTER TABLE "avalon"."translations" DROP CONSTRAINT IF EXISTS translations_key_shape;

UPDATE "avalon"."translations" SET "key" = 'avalon.' || substring("key" from 9), "updated_by" = 'system'
WHERE "key" LIKE 'storage.%' AND deleted_at IS NULL;

ALTER TABLE "avalon"."translations" ADD CONSTRAINT translations_key_shape
  CHECK (key ~ '^avalon(\.[a-z0-9_]+)+$');
