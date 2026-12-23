-- Seed microservice config keys into boilerplate.config_entries.
-- Container-shaped from birth (docker-dev is the only dev shape — the host
-- path is dead platform-wide): nats/be coordinates are the infra-network
-- truth. Registration advertise truth is injected per-boot via
-- PRIMEBRICK_ADVERTISE_URL (never seeded). Shield/gateway secrets are NOT
-- seeded — demolished platform-wide (proof-of-possession signing replaced
-- them; adding-a-service.mdx §3 "Never seed shield/gateway secrets").
-- Infra keys cite system.* i18n namespace: they are platform-standard,
-- BE-owned, translated centrally in system.translations.
-- Bare ON CONFLICT DO NOTHING — the unique index is partial (soft-delete
-- aware) and column-list inference cannot target a partial index.

INSERT INTO "boilerplate"."config_entries" ("key", "value", "type", "label_key", "description_key", "reserved", "created_by", "updated_by")
VALUES
  ('nats_url', 'nats://primebrick-nats:4222', 'string', 'system.settings.config.infra.nats_url.label', 'system.settings.config.infra.nats_url.description', false, 'system', 'system'),
  ('service_code', 'boilerplate', 'string', 'system.settings.config.infra.service_code.label', 'system.settings.config.infra.service_code.description', false, 'system', 'system'),
  ('http_port', '3008', 'string', 'system.settings.config.infra.http_port.label', 'system.settings.config.infra.http_port.description', false, 'system', 'system'),
  ('service_base_url', 'http://localhost:3008', 'string', 'system.settings.config.infra.service_base_url.label', 'system.settings.config.infra.service_base_url.description', false, 'system', 'system'),
  ('be_base_url', 'http://host.docker.internal:3001', 'string', 'system.settings.config.infra.be_base_url.label', 'system.settings.config.infra.be_base_url.description', false, 'system', 'system')
ON CONFLICT DO NOTHING;
