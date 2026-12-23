-- Seed microservice config keys into blaise.config_entries.
-- Container-shaped values (docker-dev doctrine: the config rows are the
-- truth inside the fabric — nats by service name, BE by host.docker.internal).
-- service_base_url stays loopback-shaped like the fleet: registration
-- advertises PRIMEBRICK_ADVERTISE_URL instead (arch-dynamic-port-fabric R.11).
-- Shield/gateway secrets are NOT seeded — the shared client-shield
-- verification was demolished platform-wide (adding-a-service.mdx §3).

INSERT INTO "blaise"."config_entries" ("key", "value", "type", "label_key", "description_key", "reserved", "created_by", "updated_by")
SELECT * FROM (VALUES
  ('nats_url', 'nats://primebrick-nats:4222', 'string', 'system.settings.config.infra.nats_url.label', 'system.settings.config.infra.nats_url.description', false, 'system', 'system'),
  ('service_code', 'blaise', 'string', 'system.settings.config.infra.service_code.label', 'system.settings.config.infra.service_code.description', false, 'system', 'system'),
  ('http_port', '3010', 'string', 'system.settings.config.infra.http_port.label', 'system.settings.config.infra.http_port.description', false, 'system', 'system'),
  ('service_base_url', 'http://localhost:3010', 'string', 'system.settings.config.infra.service_base_url.label', 'system.settings.config.infra.service_base_url.description', false, 'system', 'system'),
  ('be_base_url', 'http://host.docker.internal:3001', 'string', 'system.settings.config.infra.be_base_url.label', 'system.settings.config.infra.be_base_url.description', false, 'system', 'system')
) AS seed(key, value, type, label_key, description_key, reserved, created_by, updated_by)
WHERE NOT EXISTS (SELECT 1 FROM "blaise"."config_entries" existing WHERE existing."key" = seed.key);
