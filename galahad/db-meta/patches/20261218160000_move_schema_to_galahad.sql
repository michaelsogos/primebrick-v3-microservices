-- Galahad rename — schema migration kms -> galahad (T5, arthurian naming
-- ratified 2026-12-18: the pure knight, sole worthy custodian of the
-- Grail = the incorruptible custodian of the keys).
--
-- DOCTRINE-COMPLIANT BY CONSTRUCTION: no shipped patch was edited — the
-- lineage replays history truthfully. Fresh installs create everything in
-- schema kms exactly as the platform was born, then THIS patch moves every
-- object into galahad; databases already renamed (dev, manual one-time
-- ALTER SCHEMA RENAME) find no kms schema and no-op. Both end in the same
-- state — the rename is history, never a rewrite.
--
-- The composite types shadowing each table travel with their table's
-- SET SCHEMA; indexes likewise. Objects census at writing (dev live):
-- 7 tables + 2 sequences, zero enums/views/functions. DROP SCHEMA without
-- CASCADE is deliberate: any residue fails the patch LOUD instead of
-- silently deleting what the census missed.

DO $$
DECLARE
  obj record;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'kms') THEN
    CREATE SCHEMA IF NOT EXISTS galahad;
    FOR obj IN SELECT tablename AS name FROM pg_tables WHERE schemaname = 'kms' LOOP
      EXECUTE format('ALTER TABLE kms.%I SET SCHEMA galahad', obj.name);
    END LOOP;
    FOR obj IN SELECT sequencename AS name FROM pg_sequences WHERE schemaname = 'kms' LOOP
      EXECUTE format('ALTER SEQUENCE kms.%I SET SCHEMA galahad', obj.name);
    END LOOP;
    DROP SCHEMA kms;
  END IF;
END $$;
