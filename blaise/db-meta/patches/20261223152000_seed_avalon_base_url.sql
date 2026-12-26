-- Seed avalon_base_url — the mesh address of the avalon bytepath for
-- machine-to-machine traffic (T3: template boot deposit + generation staging).
-- host.docker.internal-shaped like be_base_url: the advertise-URL truth of
-- the dev fabric — never loopback, never the browser-plane localhost value
-- herald uses for externally-embedded asset links.

INSERT INTO "blaise"."config_entries" ("key", "value", "type", "label_key", "description_key", "reserved", "created_by", "updated_by")
SELECT * FROM (VALUES
  ('avalon_base_url', 'http://host.docker.internal:3009', 'string', 'system.settings.config.infra.avalon_base_url.label', 'system.settings.config.infra.avalon_base_url.description', false, 'system', 'system')
) AS seed(key, value, type, label_key, description_key, reserved, created_by, updated_by)
WHERE NOT EXISTS (SELECT 1 FROM "blaise"."config_entries" existing WHERE existing."key" = seed.key);
