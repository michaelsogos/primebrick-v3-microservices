-- Seed microservice config keys into storage.config_entries.
-- These replace ENV vars (env-policy: only DATABASE_URL + DATABASE_SCHEMA
-- come from .env). Runs AFTER the entity-generated patch that creates
-- config_entries — timestamp ordering is the contract.
--
-- service_client_shield_key is generated per environment (never committed,
-- never shared): only its sha256 hash travels to system.client_registry
-- via service.register.

INSERT INTO "storage"."config_entries" ("key", "value", "type", "label_key", "description_key", "reserved", "created_by", "updated_by")
VALUES
  ('nats_url', 'nats://127.0.0.1:4222', 'string', 'system.settings.config.infra.nats_url.label', 'system.settings.config.infra.nats_url.description', false, 'system', 'system'),
  ('service_code', 'storage', 'string', 'system.settings.config.infra.service_code.label', 'system.settings.config.infra.service_code.description', false, 'system', 'system'),
  ('http_port', '3009', 'string', 'system.settings.config.infra.http_port.label', 'system.settings.config.infra.http_port.description', false, 'system', 'system'),
  ('service_base_url', 'http://localhost:3009', 'string', 'system.settings.config.infra.service_base_url.label', 'system.settings.config.infra.service_base_url.description', false, 'system', 'system'),
  ('be_base_url', 'http://localhost:3001', 'string', 'system.settings.config.infra.be_base_url.label', 'system.settings.config.infra.be_base_url.description', false, 'system', 'system'),
  ('service_client_shield_key', encode(gen_random_bytes(32), 'hex'), 'string', 'system.settings.config.auth.service_client_shield_key.label', 'system.settings.config.auth.service_client_shield_key.description', false, 'system', 'system'),
  ('service_client_shield_secret', '__ROTATED_BY_SECRET_ENGINE__', 'secret', 'system.settings.config.auth.service_client_shield_secret.label', 'system.settings.config.auth.service_client_shield_secret.description', true, 'system', 'system'),
  ('service_client_shield_secret_header', 'x-client-shield-secret', 'string', 'system.settings.config.auth.service_client_shield_secret_header.label', 'system.settings.config.auth.service_client_shield_secret_header.description', false, 'system', 'system')
ON CONFLICT ("key") DO NOTHING;

-- Storage plane config (T3/T3 bis ratified design). SeaweedFS is reachable only
-- from this microservice; byte traffic never leaves the BE-shielded path.
-- threat_intel_feed_enabled is seeded 'true' — default ON, admin-disattivabile
-- (user ratification 2026-12-13); air-gapped installs degrade gracefully to
-- structural + clamd-local scanning only.
INSERT INTO "storage"."config_entries" ("key", "value", "type", "label_key", "description_key", "reserved", "created_by", "updated_by")
VALUES
  ('seaweedfs_s3_endpoint', 'http://localhost:8333', 'string', 'storage.settings.config.seaweedfs_s3_endpoint.label', 'storage.settings.config.seaweedfs_s3_endpoint.description', false, 'system', 'system'),
  ('seaweedfs_filer_endpoint', 'http://localhost:8888', 'string', 'storage.settings.config.seaweedfs_filer_endpoint.label', 'storage.settings.config.seaweedfs_filer_endpoint.description', false, 'system', 'system'),
  ('seaweedfs_access_key', 'PRIMEBRICKDEVS3ACCESS', 'string', 'storage.settings.config.seaweedfs_access_key.label', 'storage.settings.config.seaweedfs_access_key.description', false, 'system', 'system'),
  ('seaweedfs_secret_key', '__ROTATED_BY_SECRET_ENGINE__', 'secret', 'storage.settings.config.seaweedfs_secret_key.label', 'storage.settings.config.seaweedfs_secret_key.description', true, 'system', 'system'),
  ('physical_buckets', 'primebrick-ingest,primebrick-private,primebrick-quarantine,primebrick-assets', 'string', 'storage.settings.config.physical_buckets.label', 'storage.settings.config.physical_buckets.description', false, 'system', 'system'),
  ('scan_l1_hash_reputation_enabled', 'true', 'boolean', 'storage.settings.config.scan_l1.label', 'storage.settings.config.scan_l1.description', false, 'system', 'system'),
  ('scan_l2_structural_enabled', 'true', 'boolean', 'storage.settings.config.scan_l2.label', 'storage.settings.config.scan_l2.description', false, 'system', 'system'),
  ('scan_l3_clamav_enabled', 'true', 'boolean', 'storage.settings.config.scan_l3.label', 'storage.settings.config.scan_l3.description', false, 'system', 'system'),
  ('threat_intel_feed_enabled', 'true', 'boolean', 'storage.settings.config.threat_intel_feed.label', 'storage.settings.config.threat_intel_feed.description', false, 'system', 'system'),
  ('threat_intel_feed_url', 'https://bazaar.abuse.ch/export/txt/sha256/full/', 'string', 'storage.settings.config.threat_intel_feed_url.label', 'storage.settings.config.threat_intel_feed_url.description', false, 'system', 'system'),
  ('upload_ticket_ttl_seconds', '900', 'number', 'storage.settings.config.upload_ticket_ttl.label', 'storage.settings.config.upload_ticket_ttl.description', false, 'system', 'system'),
  ('download_ticket_ttl_seconds', '300', 'number', 'storage.settings.config.download_ticket_ttl.label', 'storage.settings.config.download_ticket_ttl.description', false, 'system', 'system'),
  ('quarantine_retention_days', '90', 'number', 'storage.settings.config.quarantine_retention.label', 'storage.settings.config.quarantine_retention.description', false, 'system', 'system'),
  ('multipart_upload_ttl_hours', '24', 'number', 'storage.settings.config.multipart_ttl.label', 'storage.settings.config.multipart_ttl.description', false, 'system', 'system')
ON CONFLICT ("key") DO NOTHING;
