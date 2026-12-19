-- 0004 — container-shaped infra coordinates (docker-dev doctrine — user
-- directive 2026-12-18: chancellor lives ONLY in containers; plan
-- chancellor-docker-dev C.4). Inside primebrick-infra-net the loopback
-- values are unreachable-by-construction: the container's 127.0.0.1 is
-- itself. Coordinates become the infra-net aliases / the host gateway:
--
--   nats_url    → nats://primebrick-nats:4222        (infra-net alias, verified)
--   be_base_url → http://host.docker.internal:3001   (BE stays on host during
--                 the migration wave; Docker Desktop forwards host-loopback
--                 services — reachability probe-ledgered)
--
-- service_base_url stays localhost:3006 — the port is published on the host
-- loopback, which is exactly what the BE-on-host proxy target needs.
-- Production never reads this seed path: terraform provisions deployment
-- coordinates per environment.

UPDATE "chancellor"."config_entries" SET "value" = 'nats://primebrick-nats:4222' WHERE "key" = 'nats_url';
UPDATE "chancellor"."config_entries" SET "value" = 'http://host.docker.internal:3001' WHERE "key" = 'be_base_url';
