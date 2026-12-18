-- Service-local redis_url — docker-dev doctrine companion of
-- 20261218150000_config_container_shaped.sql. The mesh rendezvous and the
-- cache share one redis client whose coordinate normally arrives BE-shared
-- (loopback-shaped for host processes). Inside the dev container loopback
-- is the container itself — the KMS mesh is fail-loud without its substrate
-- by design, so the override is mandatory, never optional. The sdk resolves
-- service-local rows over the BE-shared global; production never provisions
-- this row, keeping the global genuinely single-point there.
-- Idempotent by construction: key-uniqueness is application-level (the
-- table's only PK is uuid), so the guard is explicit.

INSERT INTO "kms"."config_entries" ("key", "value", "type", "label_key", "description_key", "reserved", "created_by", "updated_by")
SELECT 'redis_url', 'redis://redis:6379', 'string', 'system.settings.config.infra.redis_url.label', 'system.settings.config.infra.redis_url.description', false, 'system', 'system'
WHERE NOT EXISTS (SELECT 1 FROM "kms"."config_entries" WHERE "key" = 'redis_url');
