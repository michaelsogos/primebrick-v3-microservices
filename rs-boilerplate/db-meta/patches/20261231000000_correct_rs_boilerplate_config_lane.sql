-- Corrective patch — lane-shape config truth (never edit the applied seed:
-- the migration engine refuses drift, corrections arrive as NEW patches).
-- The original seed carried the machine-dev era coordinates (port 3021,
-- host-published base urls). The governed lane shape is: fabric port 3020
-- (devstack-uat wiring), advertise through the container DNS name, host
-- ports never published (R2 doctrine). The live dev db was already corrected
-- manually in the machine-dev days; this patch makes the template itself
-- carry the truth so a fresh clone boots right the first time.

UPDATE "boilerplate"."config_entries"
SET "value" = '3020', "updated_by" = 'system', "updated_at" = now()
WHERE "key" = 'http_port';

UPDATE "boilerplate"."config_entries"
SET "value" = 'http://host.docker.internal:3020', "updated_by" = 'system', "updated_at" = now()
WHERE "key" = 'service_base_url';
