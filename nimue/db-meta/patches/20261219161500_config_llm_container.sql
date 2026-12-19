-- 20261219161500 — llm endpoint container-shaped (docker-dev fleet wave).
-- The dev llama.cpp server listens on the host; inside primebrick-infra-net
-- loopback is the container itself. host.docker.internal forwards to host
-- services in the Docker Desktop topology (crm/herald precedent, measured).

UPDATE "ai"."config_entries" SET "value" = 'http://host.docker.internal:8080/v1' WHERE "key" = 'llm_base_url';
