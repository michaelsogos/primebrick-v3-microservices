-- Corrective: avalon_base_url passa alla forma fabric nuda.
-- Il seed originale (20261223152000) portava host.docker.internal:3009 —
-- verita' dell'era dev legacy in cui avalon pubblicava la porta sull'host.
-- Nella forma production-shaped (UAT) nessun brick pubblica porte sull'host
-- tranne lancelot: host.docker.internal:3009 e' un endpoint morto per tutti.
-- La forma fabric http://avalon:3009 risolve via DNS interno per ogni
-- container della rete primebrick-infra-net — misurato: risponde 401 (vivo).

UPDATE "blaise"."config_entries"
SET "value" = 'http://avalon:3009', "updated_by" = 'system'
WHERE "key" = 'avalon_base_url';
