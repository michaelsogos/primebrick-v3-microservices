-- Corrective: avalon_base_url passa alla forma fabric nuda.
-- Stessa classe del seed blaise (20261223152000): host.docker.internal:3009
-- era verita' dell'era dev legacy; nella forma production-shaped nessun
-- brick pubblica porte sull'host tranne lancelot. La forma fabric
-- http://avalon:3009 risolve via DNS interno per ogni container della rete
-- primebrick-infra-net — misurato: risponde 401 (vivo).

UPDATE "bedivere"."config_entries"
SET "value" = 'http://avalon:3009', "updated_by" = 'system'
WHERE "key" = 'avalon_base_url';
