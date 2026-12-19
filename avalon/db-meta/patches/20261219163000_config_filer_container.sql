-- 20261219163000 — seaweedfs filer endpoint container-shaped (docker-dev fleet
-- wave). The filer endpoint is plaintext config (never vault-migrated); inside
-- primebrick-infra-net loopback is the container itself. host.docker.internal
-- forwards to the host-published port in the Docker Desktop transition
-- topology and resolves host-side too — the universal address (R.11).

UPDATE "storage"."config_entries" SET "value" = 'http://host.docker.internal:8888' WHERE "key" = 'seaweedfs_filer_endpoint';
