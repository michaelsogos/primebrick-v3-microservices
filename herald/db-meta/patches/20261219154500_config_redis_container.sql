-- 20261219154500 — service-local redis_url override (docker-dev fleet wave).
-- The BE-shared global redis_url is host-loopback truth (redis://127.0.0.1)
-- — correct for the BE and host processes, unreachable-by-construction
-- inside a container (loopback is the container itself). The SDK compose
-- order (create-microservice.ts:762-768) lets the service-local row win
-- over the shared global; production never provisions the local row, so
-- the global stays the single point where sharing is genuine.
-- Reference shape: galahad.config_entries redis_url row.

INSERT INTO "herald"."config_entries" (uuid, key, value, type, type_config, label_key, description_key, reserved, group_key, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by)
VALUES ('edd09a3c-0e44-4e80-9db1-57d35789356a', 'redis_url', 'redis://primebrick-redis:6379', 'string', NULL, 'system.settings.config.infra.redis_url.label', 'system.settings.config.infra.redis_url.description', false, NULL, now(), 'migration-container-shaping', now(), 'migration-container-shaping', 1, NULL, NULL);
