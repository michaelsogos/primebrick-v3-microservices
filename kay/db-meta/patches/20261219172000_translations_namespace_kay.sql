-- Kay rename — brick-owned translation namespace migration. The brick owns
-- the `<brick>.` i18n namespace by doctrine (the brick name IS the namespace):
-- keys follow the identity. ORDER IS LOAD-BEARING (measured twice 2026-12-19):
-- the stale constraint must drop first, keys rewrite while unconstrained,
-- and the new ^kay shape validates last — any other order re-validates the
-- wrong shape against mid-migration rows and fails loud.

ALTER TABLE "kay"."translations" DROP CONSTRAINT IF EXISTS translations_key_shape;

UPDATE "kay"."translations" SET "key" = 'kay.' || substring("key" from 9), "updated_by" = 'system'
WHERE "key" LIKE 'webhook.%' AND deleted_at IS NULL;

ALTER TABLE "kay"."translations" ADD CONSTRAINT translations_key_shape
  CHECK (key ~ '^kay(\.[a-z0-9_]+)+$');
