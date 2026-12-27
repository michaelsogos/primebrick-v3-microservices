-- Seed microservice config keys into rs_boilerplate.config_entries.
-- These replace ENV vars (env-policy: only DATABASE_URL comes from .env).
-- Runs AFTER the entity patch that creates config_entries — timestamp
-- ordering is the contract. Port 3021 is the rust-boilerplate seed;
-- adjust on clone (one per service, never reused).
--
-- service_base_url uses host.docker.internal from the start: the dockerized
-- gateway topology lesson (py 20261221000000) is inherited, never relearned —
-- the gateway container reaches the brick through the published host port.

INSERT INTO "rs_boilerplate"."config_entries" ("key", "value", "type", "label_key", "description_key", "reserved", "created_by", "updated_by")
VALUES
  ('nats_url', 'nats://primebrick-nats:4222', 'string', 'system.settings.config.infra.nats_url.label', 'system.settings.config.infra.nats_url.description', false, 'system', 'system'),
  ('service_code', 'rs_boilerplate', 'string', 'system.settings.config.infra.service_code.label', 'system.settings.config.infra.service_code.description', false, 'system', 'system'),
  ('http_port', '3021', 'string', 'system.settings.config.infra.http_port.label', 'system.settings.config.infra.http_port.description', false, 'system', 'system'),
  ('service_base_url', 'http://host.docker.internal:3021', 'string', 'system.settings.config.infra.service_base_url.label', 'system.settings.config.infra.service_base_url.description', false, 'system', 'system'),
  ('be_base_url', 'http://host.docker.internal:3001', 'string', 'system.settings.config.infra.be_base_url.label', 'system.settings.config.infra.be_base_url.description', false, 'system', 'system'),
  ('db_migration.mode', 'apply', 'string', 'system.settings.config.infra.db_migration_mode.label', 'system.settings.config.infra.db_migration_mode.description', false, 'system', 'system')
ON CONFLICT ("key") DO NOTHING;
