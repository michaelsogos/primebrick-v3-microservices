-- 20261219121000 — container-shaped infra coordinates (docker-dev doctrine
-- — user directive 2026-12-19: the whole fleet migrates into containers;
-- herald first, lane arch-dynamic-port-fabric). Inside primebrick-infra-net
-- the loopback values are unreachable-by-construction: the container's
-- 127.0.0.1 is itself. Coordinates become the infra-net aliases / the host
-- gateway (reference pattern: chancellor 0004, probe-ledgered in
-- chancellor-docker-dev Parte B):
--
--   nats_url    → nats://primebrick-nats:4222        (infra-net alias)
--   be_base_url → http://host.docker.internal:3001   (BE on host during the
--                 migration wave; Docker Desktop forwards host-loopback)
--
-- service_base_url stays localhost:3008 — the port is published on the host
-- loopback, exactly what the BE-on-host proxy target needs. Production
-- never reads this seed path: terraform provisions per environment.

UPDATE "herald"."config_entries" SET "value" = 'nats://primebrick-nats:4222' WHERE "key" = 'nats_url';
UPDATE "herald"."config_entries" SET "value" = 'http://host.docker.internal:3001' WHERE "key" = 'be_base_url';
