-- 20261219153000 — container-shaped infra coordinates (docker-dev doctrine
-- — user directive 2026-12-19: the whole fleet migrates into containers,
-- lane arch-dynamic-port-fabric fleet wave). Inside primebrick-infra-net
-- the loopback values are unreachable-by-construction: the container's
-- 127.0.0.1 is itself. Coordinates become the infra-net aliases / the host
-- gateway (reference pattern: herald 20261219121000, chancellor 0004):
--
--   nats_url    → nats://primebrick-nats:4222        (infra-net alias)
--   be_base_url → http://host.docker.internal:3001   (BE on host during the
--                 migration wave; Docker Desktop forwards host-loopback)
--
-- service_base_url is registration fallback only — the container's real
-- advertise arrives orchestrator-injected via PRIMEBRICK_ADVERTISE_URL
-- (dev-stack docker entry, R.11). Production never reads this seed path:
-- terraform provisions per environment.

UPDATE "crm"."config_entries" SET "value" = 'nats://primebrick-nats:4222' WHERE "key" = 'nats_url';
UPDATE "crm"."config_entries" SET "value" = 'http://host.docker.internal:3001' WHERE "key" = 'be_base_url';
