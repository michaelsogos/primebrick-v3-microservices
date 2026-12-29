-- Seed demo rows for boilerplate.test_items — the browser page is never
-- born empty (mirror of the boilerplate doctrine: the example entity carries
-- example rows, deleted on clone with the entity itself). created_by/updated_by
-- stamp the seed actor honestly.

INSERT INTO "boilerplate"."test_items" ("name", "note", "enabled", "created_by", "updated_by")
VALUES
  ('demo-item-alpha', 'seed row — the example entity is never born empty', true, 'system:boilerplate', 'system:boilerplate'),
  ('demo-item-beta', 'second seed row — replace with your domain data on clone', false, 'system:boilerplate', 'system:boilerplate')
ON CONFLICT ("name") DO NOTHING;
