-- Kay rename — schema migration webhook -> kay (arthurian naming ratified
-- 2026-12-19: sir Kay, the seneschal who receives and examines arrivals at
-- court and directs them inward = the DMZ ingress router).
--
-- RE-ARCH ESSENCE (arch-dynamic-port-fabric R.15): the rename IS the
-- re-architecture — serviceCode webhook put the system jobs inside the
-- ingress catch-all webhook.> (fatal intra-stream overlap). Post-rename the
-- jobs live in kay.* by construction, the ingress keeps its honest domain
-- capture. "webhook" survives ONLY as domain vocabulary (public path,
-- subject namespace, stream capture) — never as brick identity.
--
-- DOCTRINE-COMPLIANT: no shipped patch edited — replaying history, never
-- rewriting (T5 galahad precedent). Fresh installs create schema webhook
-- truthfully, then THIS patch moves every object; dev databases renamed
-- manually no-op. DROP without CASCADE fails loud on census gaps.

DO $$
DECLARE
  obj record;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'webhook') THEN
    CREATE SCHEMA IF NOT EXISTS kay;
    FOR obj IN SELECT tablename AS name FROM pg_tables WHERE schemaname = 'webhook' LOOP
      EXECUTE format('ALTER TABLE webhook.%I SET SCHEMA kay', obj.name);
    END LOOP;
    FOR obj IN SELECT sequencename AS name FROM pg_sequences WHERE schemaname = 'webhook' LOOP
      EXECUTE format('ALTER SEQUENCE webhook.%I SET SCHEMA kay', obj.name);
    END LOOP;
    DROP SCHEMA webhook;
  END IF;
END $$;
