-- Fix service_base_url for the dockerized-gateway topology.
--
-- The seed shipped 'http://localhost:3020' — correct when the BE gateway ran
-- on the dev host. The gateway now runs in a container on primebrick-infra-net
-- (the vite-dev-hardening/docker-dev infrastructure wave), where localhost is
-- the gateway container itself: every /svc/py_boilerplate proxying dies with 502.
--
-- The mirror contract is already in this seed family: be_base_url uses
-- host.docker.internal for the brick→BE direction; the TS bricks advertise
-- themselves through PRIMEBRICK_ADVERTISE_URL=http://host.docker.internal:<port>
-- (dev-stack.mjs). The python brick advertises through config_entries by
-- doctrine — so the VALUE is fixed here, in data, never in env.
--
-- host.docker.internal resolves the published host port from inside any
-- container (probe-verified: primebrick-py-boilerplate:3020 and
-- host.docker.internal:3020 both answer /health 200 from the gateway
-- container; localhost refuses).

UPDATE "py_boilerplate"."config_entries"
SET "value" = 'http://host.docker.internal:3020', "updated_by" = 'system'
WHERE "key" = 'service_base_url';
