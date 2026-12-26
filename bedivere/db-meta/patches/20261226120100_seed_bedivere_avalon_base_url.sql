-- Seed avalon_base_url — the mesh address of the avalon bytepath for
-- machine-to-machine traffic (P6 custody deposit + archive read). Same
-- host.docker.internal-shaped advertise truth as the blaise seed precedent
-- (20261223152000) — never loopback.

INSERT INTO "bedivere"."config_entries" ("key", "value", "type", "label_key", "description_key", "reserved", "created_by", "updated_by")
SELECT * FROM (VALUES
  ('avalon_base_url', 'http://host.docker.internal:3009', 'string', 'system.settings.config.infra.avalon_base_url.label', 'system.settings.config.infra.avalon_base_url.description', false, 'system', 'system')
) AS seed(key, value, type, label_key, description_key, reserved, created_by, updated_by)
WHERE NOT EXISTS (SELECT 1 FROM "bedivere"."config_entries" existing WHERE existing."key" = seed.key);
