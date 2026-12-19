-- 20261219160000 — container-shaped infra coordinates (docker-dev fleet wave,
-- reference: crm 20261219153000 + herald). Inside primebrick-infra-net the
-- loopback values are unreachable-by-construction:
--
--   nats_url    → nats://primebrick-nats:4222        (infra-net alias)
--   be_base_url → http://host.docker.internal:3001   (BE on host during the
--                 migration wave; Docker Desktop forwards host-loopback)
--   redis_url   → redis://primebrick-redis:6379      (service-local row wins
--                 over the BE-shared host-loopback global per the SDK compose
--                 order — production never provisions the local row)

UPDATE "storage"."config_entries" SET "value" = 'nats://primebrick-nats:4222' WHERE "key" = 'nats_url';
UPDATE "storage"."config_entries" SET "value" = 'http://host.docker.internal:3001' WHERE "key" = 'be_base_url';
INSERT INTO "storage"."config_entries" (uuid, key, value, type, type_config, label_key, description_key, reserved, group_key, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by)
VALUES ('6ed00579-3fd6-4840-a8f3-517ae72fbb15', 'redis_url', 'redis://primebrick-redis:6379', 'string', NULL, 'system.settings.config.infra.redis_url.label', 'system.settings.config.infra.redis_url.description', false, NULL, now(), 'migration-container-shaping', now(), 'migration-container-shaping', 1, NULL, NULL);
