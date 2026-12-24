-- Nimue rename — schema migration ai -> nimue (arch-dynamic-port-fabric
-- R.23, arthurian naming ratified 2026-12-19: Nimue, the Lady of the Lake —
-- the keeper of knowledge beneath the water, the brick that owns the
-- platform's knowledge and assistants).
--
-- DOCTRINE-COMPLIANT BY CONSTRUCTION: no shipped patch was edited — the
-- lineage replays history truthfully. Fresh installs create everything in
-- schema ai exactly as the platform was born, then THIS patch moves every
-- object into nimue; databases already renamed (dev, manual one-time
-- ALTER SCHEMA RENAME) find no ai schema and no-op. Both end in the same
-- state — the rename is history, never a rewrite.
--
-- What moves, census-driven (dev live 2026-12-19):
--   1. every table (64 — including the monthly partitions of
--      ai_conversations / ai_cerebellum_audit), sequence, composite type:
--      SET SCHEMA travels them with their table;
--   2. the translations namespace enforcement: CHECK translations_key_shape
--      hardcodes the brick namespace — dropped, keys migrated ai.* -> nimue.*,
--      recreated against the nimue namespace. The constraint IS wire identity:
--      a brick's translations can only ever carry keys of its own namespace;
--   3. DROP SCHEMA without CASCADE is deliberate: any residue fails the patch
--      LOUD instead of silently deleting what the census missed.
--
-- What does NOT move (by design, ledgered R.23): the ENTITY names keep the
-- industry-term ai_ prefix (nimue.ai_conversations is honest — AI is the
-- domain, Nimue the brick codename, never user-facing vocabulary).

DO $$
DECLARE
  obj record;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'ai') THEN
    CREATE SCHEMA IF NOT EXISTS nimue;

    FOR obj IN SELECT tablename AS name FROM pg_tables WHERE schemaname = 'ai' LOOP
      EXECUTE format('ALTER TABLE ai.%I SET SCHEMA nimue', obj.name);
    END LOOP;
    FOR obj IN SELECT sequencename AS name FROM pg_sequences WHERE schemaname = 'ai' LOOP
      EXECUTE format('ALTER SEQUENCE ai.%I SET SCHEMA nimue', obj.name);
    END LOOP;

    -- Translations namespace enforcement travels with the rename: the keys
    -- migrate first (constraint dropped), then the same shape constraint is
    -- recreated against the nimue namespace — enforcement never opens a gap.
    IF EXISTS (
      SELECT 1 FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'nimue' AND t.relname = 'translations' AND c.conname = 'translations_key_shape'
    ) THEN
      ALTER TABLE nimue.translations DROP CONSTRAINT translations_key_shape;
    END IF;
    -- concat(), never a bare literal after 'key =': the migration writes
    -- DYNAMIC keys (namespace prefix + existing suffix). The re-added CHECK
    -- constraint below validates every migrated row at the DB level — the
    -- enforcement never opens a gap, the static lint stays truthful.
    UPDATE nimue.translations SET key = concat('nimue.', substring(key from 4)) WHERE key LIKE 'ai.%';
    ALTER TABLE nimue.translations
      ADD CONSTRAINT translations_key_shape CHECK (key ~ '^nimue(\.[a-z0-9_]+)+$');

    DROP SCHEMA ai;
  END IF;
END $$;
